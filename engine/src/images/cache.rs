//! The bounded on-disk cache of transformed images, ported from `server/image-cache.ts` with its
//! on-disk format unchanged, so the cache stays valid when the `images` feature moves between Bun
//! and the engine:
//!
//! - one file per entry, `<sha256 hex of the transform key>.<format>`, in `SOUSVIDE_IMAGE_CACHE_DIR`;
//! - a write goes to `<name>.<format>.tmp` and is renamed into place, so a crash never leaves a
//!   truncated file that a later start would serve; a start deletes leftover temporary files;
//! - the directory may hold other files (it defaults to a folder under the data directory), so the
//!   cache only reads, cleans up and evicts the names it writes itself;
//! - the index is rebuilt from the directory once, oldest modification time first, so a restart
//!   keeps what a previous run (of either process) stored; a hit moves its entry to the back, and
//!   eviction takes from the front while the total is over `SOUSVIDE_IMAGE_CACHE_BYTES`;
//! - an entry larger than the whole budget is not stored.
//!
//! Only one process owns the directory at a time: while the engine serves `images`, Bun's endpoint
//! stands down its cache (`engineOwns('images')`), so two indexes never evict each other's files.
//!
//! The index also remembers each entry's `ETag` (SHA-1 of the bytes, base64url, as the endpoint
//! sends it) once computed, so a hit costs one file read and no hashing.

use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use bytes::Bytes;
use sha1::Sha1;
use sha2::{Digest as _, Sha256};
use tokio::sync::OnceCell;

const TEMPORARY_SUFFIX: &str = ".tmp";

/// `FORMAT`: `/^[a-z0-9]{1,10}$/u`.
#[must_use]
pub fn is_cache_format(format: &str) -> bool {
	(1..=10).contains(&format.len())
		&& format
			.bytes()
			.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

/// The file name stem of a key: its SHA-256 in lowercase hex.
#[must_use]
pub fn hash_key(key: &str) -> String {
	let digest = Sha256::digest(key.as_bytes());
	let mut name = String::with_capacity(64);

	for byte in digest {
		name.push(char::from(b"0123456789abcdef"[usize::from(byte >> 4)]));
		name.push(char::from(b"0123456789abcdef"[usize::from(byte & 0x0f)]));
	}

	name
}

/// `etagOf`: the quoted base64url SHA-1 of the bytes.
#[must_use]
pub fn etag_of(bytes: &[u8]) -> Arc<str> {
	Arc::from(format!(
		"\"{}\"",
		URL_SAFE_NO_PAD.encode(Sha1::digest(bytes))
	))
}

/// A file name the cache owns: `OWNED` (`/^(?<name>[0-9a-f]{64})\.(?<format>[a-z0-9]{1,10})(?<temporary>\.tmp)?$/u`).
#[derive(Debug, Clone, PartialEq, Eq)]
enum Owned {
	Entry { name: String, format: String },
	Temporary,
}

fn owned(file_name: &str) -> Option<Owned> {
	let name = file_name.get(..64)?;

	if !name
		.bytes()
		.all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
	{
		return None;
	}

	let rest = file_name.get(64..)?.strip_prefix('.')?;

	// Read the suffix from the match, not the name: a finished entry may itself have the format `tmp`.
	if let Some(format) = rest.strip_suffix(TEMPORARY_SUFFIX)
		&& is_cache_format(format)
	{
		return Some(Owned::Temporary);
	}

	is_cache_format(rest).then(|| Owned::Entry {
		name: name.to_owned(),
		format: rest.to_owned(),
	})
}

#[derive(Debug, Clone)]
struct Entry {
	format: String,
	size: u64,
	etag: Option<Arc<str>>,
	/// Position in the recency order.
	seq: u64,
}

#[derive(Debug, Default)]
struct Index {
	entries: HashMap<String, Entry>,
	/// Recency: oldest first.
	order: BTreeMap<u64, String>,
	next: u64,
	total: u64,
}

impl Index {
	fn insert(&mut self, name: String, format: String, size: u64, etag: Option<Arc<str>>) {
		// Replacing an entry (two formats found by a scan, or two writers racing) must not leave its old
		// size in the total or its old position in the order, where eviction would remove the new one.
		self.remove(&name);
		let seq = self.next;
		self.next += 1;
		self.order.insert(seq, name.clone());
		self.total += size;
		self.entries.insert(
			name,
			Entry {
				format,
				size,
				etag,
				seq,
			},
		);
	}

	fn remove(&mut self, name: &str) -> Option<Entry> {
		let entry = self.entries.remove(name)?;
		self.order.remove(&entry.seq);
		self.total -= entry.size;
		Some(entry)
	}

	fn touch(&mut self, name: &str) {
		let seq = self.next;

		if let Some(entry) = self.entries.get_mut(name) {
			self.order.remove(&entry.seq);
			entry.seq = seq;
			self.next += 1;
			self.order.insert(seq, name.to_owned());
		}
	}

	/// Takes entries from the front until the total fits.
	fn evict(&mut self, max_bytes: u64) -> Vec<(String, Entry)> {
		let mut evicted = Vec::new();

		while self.total > max_bytes {
			let Some((_, name)) = self.order.pop_first() else {
				break;
			};

			if let Some(entry) = self.entries.remove(&name) {
				self.total -= entry.size;
				evicted.push((name, entry));
			}
		}

		evicted
	}
}

/// A cache hit.
#[derive(Debug, Clone)]
pub struct Cached {
	pub bytes: Bytes,
	pub format: String,
	pub etag: Arc<str>,
}

/// The transform cache in one directory.
#[derive(Debug)]
pub struct ImageCache {
	dir: PathBuf,
	max_bytes: u64,
	index: Mutex<Index>,
	ready: OnceCell<()>,
}

fn path_of(dir: &Path, name: &str, format: &str) -> PathBuf {
	dir.join(format!("{name}.{format}"))
}

/// Removes files, ignoring the ones already gone.
fn delete_all(paths: &[PathBuf]) {
	for path in paths {
		if let Err(error) = std::fs::remove_file(path)
			&& error.kind() != io::ErrorKind::NotFound
		{
			eprintln!("[image] cannot delete {}: {error}", path.display());
		}
	}
}

/// What a start found in the directory, oldest first.
fn scan(dir: &Path) -> io::Result<Vec<(String, String, u64)>> {
	std::fs::create_dir_all(dir)?;

	let mut found: Vec<(SystemTime, String, String, u64)> = Vec::new();
	let mut temporary = Vec::new();

	for item in std::fs::read_dir(dir)? {
		let item = item?;
		let Some(file_name) = item.file_name().to_str().map(str::to_owned) else {
			continue;
		};

		match owned(&file_name) {
			None => {}
			// A write that never finished; its content can't be trusted.
			Some(Owned::Temporary) => temporary.push(item.path()),
			Some(Owned::Entry { name, format }) => {
				let Ok(metadata) = item.metadata() else {
					continue;
				};

				if metadata.is_file() {
					let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
					found.push((modified, name, format, metadata.len()));
				}
			}
		}
	}

	// Oldest first, so the least recently written files are evicted first after a restart.
	found.sort_by_key(|(modified, ..)| *modified);

	// One key stored in two formats (the format setting changed between runs): the newer file wins,
	// as it does in the index, and the older one is deleted instead of staying on disk unindexed,
	// where nothing would ever evict it.
	let mut kept: Vec<Option<(String, String, u64)>> = Vec::with_capacity(found.len());
	let mut position: HashMap<String, usize> = HashMap::with_capacity(found.len());
	let mut displaced = temporary;

	for (_, name, format, size) in found {
		// The newer file takes the key's place in the order, as `Index::insert` would give it
		if let Some(older) = position
			.insert(name.clone(), kept.len())
			.and_then(|index| kept[index].take())
		{
			displaced.push(path_of(dir, &older.0, &older.1));
		}

		kept.push(Some((name, format, size)));
	}

	delete_all(&displaced);

	Ok(kept.into_iter().flatten().collect())
}

/// Writes `bytes` beside `path` and renames it into place.
fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
	let mut temporary = path.as_os_str().to_owned();
	temporary.push(TEMPORARY_SUFFIX);
	let temporary = PathBuf::from(temporary);

	std::fs::write(&temporary, bytes)?;
	std::fs::rename(&temporary, path).inspect_err(|_| {
		let _ = std::fs::remove_file(&temporary);
	})
}

async fn blocking<T: Send + 'static>(
	work: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> io::Result<T> {
	tokio::task::spawn_blocking(work)
		.await
		.map_err(|error| io::Error::other(error.to_string()))?
}

impl ImageCache {
	/// A cache over `dir`, bounded by `max_bytes`. Nothing touches the disk before the first use.
	#[must_use]
	pub fn new(dir: PathBuf, max_bytes: u64) -> Self {
		Self {
			dir,
			max_bytes,
			index: Mutex::new(Index::default()),
			ready: OnceCell::new(),
		}
	}

	/// The directory the cache owns entries in.
	#[must_use]
	pub fn dir(&self) -> &Path {
		&self.dir
	}

	fn index(&self) -> std::sync::MutexGuard<'_, Index> {
		self.index.lock().unwrap_or_else(PoisonError::into_inner)
	}

	/// Builds the index from the directory once. A directory that can't be read leaves the index
	/// empty; writes then fail and are served uncached, as in the app.
	async fn initialize(&self) {
		self.ready
			.get_or_init(|| async {
				let dir = self.dir.clone();

				match blocking(move || scan(&dir)).await {
					Ok(found) => {
						let evicted = {
							let mut index = self.index();

							for (name, format, size) in found {
								index.insert(name, format, size, None);
							}

							index.evict(self.max_bytes)
						};

						self.delete(evicted).await;
					}
					Err(error) => {
						eprintln!(
							"[image] cannot read the image cache {}: {error}",
							self.dir.display()
						);
					}
				}
			})
			.await;
	}

	async fn delete(&self, evicted: Vec<(String, Entry)>) {
		if evicted.is_empty() {
			return;
		}

		let paths: Vec<PathBuf> = evicted
			.iter()
			.map(|(name, entry)| path_of(&self.dir, name, &entry.format))
			.collect();
		let _ = blocking(move || {
			delete_all(&paths);
			Ok(())
		})
		.await;
	}

	/// The stored image for `key`, if any; a hit becomes the most recent entry.
	pub async fn get(&self, key: &str) -> Option<Cached> {
		self.initialize().await;

		let name = hash_key(key);
		let (format, etag) = {
			let mut index = self.index();
			let entry = index.entries.get(&name)?;
			let found = (entry.format.clone(), entry.etag.clone());
			index.touch(&name);
			found
		};

		let path = path_of(&self.dir, &name, &format);

		let bytes = match tokio::fs::read(&path).await {
			Ok(bytes) => Bytes::from(bytes),
			Err(error) => {
				if error.kind() != io::ErrorKind::NotFound {
					eprintln!("[image] cannot read {}: {error}", path.display());
				}

				// Deleted behind our back; forget it so it is rebuilt.
				let mut index = self.index();

				if index
					.entries
					.get(&name)
					.is_some_and(|entry| entry.format == format)
				{
					index.remove(&name);
				}

				return None;
			}
		};

		let etag = etag.unwrap_or_else(|| {
			let etag = etag_of(&bytes);

			if let Some(entry) = self.index().entries.get_mut(&name) {
				entry.etag = Some(Arc::clone(&etag));
			}

			etag
		});

		Some(Cached {
			bytes,
			format,
			etag,
		})
	}

	/// Stores `bytes` for `key`, replacing any previous entry, and evicts what no longer fits.
	///
	/// # Errors
	///
	/// A format the cache can't name a file after, or a failed write.
	pub async fn put(
		&self,
		key: &str,
		bytes: Bytes,
		format: &str,
		etag: Arc<str>,
	) -> io::Result<()> {
		// Any other format would be written under a name the next start doesn't recognise as its own.
		if !is_cache_format(format) {
			return Err(io::Error::new(
				io::ErrorKind::InvalidInput,
				format!("Unsupported image cache format: {format}"),
			));
		}

		self.initialize().await;

		let name = hash_key(key);

		// Replacing an entry drops its old file first, which may have another format.
		let replaced = self.index().remove(&name);

		if let Some(replaced) = replaced {
			self.delete(vec![(name.clone(), replaced)]).await;
		}

		// An image that can't fit would only evict everything else.
		let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);

		if size > self.max_bytes {
			return Ok(());
		}

		let path = path_of(&self.dir, &name, format);
		blocking(move || write_atomically(&path, &bytes)).await?;

		let evicted = {
			let mut index = self.index();
			index.insert(name, format.to_owned(), size, Some(etag));
			index.evict(self.max_bytes)
		};

		self.delete(evicted).await;
		Ok(())
	}

	/// Bytes held on disk, as far as the index knows.
	pub async fn size(&self) -> u64 {
		self.initialize().await;
		self.index().total
	}

	/// How many entries the index holds.
	pub async fn len(&self) -> usize {
		self.initialize().await;
		self.index().entries.len()
	}

	/// Whether the index holds no entry.
	pub async fn is_empty(&self) -> bool {
		self.len().await == 0
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::images::test_support::TempDir;

	fn bytes(length: usize, fill: u8) -> Bytes {
		Bytes::from(vec![fill; length])
	}

	async fn put(cache: &ImageCache, key: &str, value: Bytes) {
		let etag = etag_of(&value);
		cache
			.put(key, value, "webp", etag)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
	}

	#[test]
	fn replacing_an_entry_keeps_the_total_and_order() {
		let mut index = Index::default();
		index.insert("a".to_owned(), "webp".to_owned(), 10, None);
		index.insert("a".to_owned(), "avif".to_owned(), 4, None);
		index.insert("b".to_owned(), "webp".to_owned(), 6, None);

		assert_eq!(index.total, 10);
		// Evicting down to 6 bytes takes the oldest live entry, "a", not "b" through a stale position
		let evicted: Vec<String> = index.evict(6).into_iter().map(|(name, _)| name).collect();
		assert_eq!(evicted, ["a"]);
		assert!(index.entries.contains_key("b"));
		assert_eq!(index.total, 6);
	}

	#[test]
	fn names_match_the_app() {
		// `new CryptoHasher('sha256').update('a|480|270|webp|').digest('hex')`
		assert_eq!(hash_key("").len(), 64);
		assert_eq!(
			hash_key("abc"),
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
		);
		// `"${new CryptoHasher('sha1').update('abc').digest('base64url')}"`
		assert_eq!(&*etag_of(b"abc"), "\"qZk-NkcGgWq6PiVxeFDCbJzQ2J0\"");
	}

	#[test]
	fn owned_names() {
		let hash = "a".repeat(64);
		assert_eq!(
			owned(&format!("{hash}.webp")),
			Some(Owned::Entry {
				name: hash.clone(),
				format: "webp".to_owned()
			})
		);
		assert_eq!(
			owned(&format!("{hash}.tmp")),
			Some(Owned::Entry {
				name: hash.clone(),
				format: "tmp".to_owned()
			})
		);
		assert_eq!(owned(&format!("{hash}.webp.tmp")), Some(Owned::Temporary));
		assert_eq!(owned(&format!("{hash}.tmp.tmp")), Some(Owned::Temporary));
		assert_eq!(owned(&format!("{}.webp", "A".repeat(64))), None);
		assert_eq!(owned(&format!("{hash}.WEBP")), None);
		assert_eq!(owned(&format!("{hash}.webp.bak")), None);
		assert_eq!(owned("notes.txt"), None);
		assert_eq!(owned(&format!("{hash}x.webp")), None);
	}

	#[tokio::test]
	async fn stores_and_reads_back_with_the_etag() {
		let dir = TempDir::new("cache-basic");
		let cache = ImageCache::new(dir.0.clone(), 1000);

		assert!(cache.get("a").await.is_none());
		put(&cache, "a", bytes(10, 1)).await;

		let hit = cache.get("a").await.unwrap_or_else(|| panic!("a hit"));
		assert_eq!(hit.bytes, bytes(10, 1));
		assert_eq!(hit.format, "webp");
		assert_eq!(hit.etag, etag_of(&bytes(10, 1)));
		assert!(dir.0.join(format!("{}.webp", hash_key("a"))).is_file());
		assert_eq!(cache.size().await, 10);
	}

	#[tokio::test]
	async fn evicts_least_recently_used_first() {
		let dir = TempDir::new("cache-evict");
		let cache = ImageCache::new(dir.0.clone(), 30);

		put(&cache, "a", bytes(10, 1)).await;
		put(&cache, "b", bytes(10, 2)).await;
		put(&cache, "c", bytes(10, 3)).await;
		// A hit makes `a` the most recent, so `b` goes first.
		assert!(cache.get("a").await.is_some());
		put(&cache, "d", bytes(10, 4)).await;

		assert!(cache.get("b").await.is_none());
		assert!(!dir.0.join(format!("{}.webp", hash_key("b"))).exists());
		for key in ["a", "c", "d"] {
			assert!(cache.get(key).await.is_some(), "{key}");
		}
		assert_eq!(cache.size().await, 30);
	}

	#[tokio::test]
	async fn an_entry_larger_than_the_budget_is_not_stored() {
		let dir = TempDir::new("cache-large");
		let cache = ImageCache::new(dir.0.clone(), 30);

		put(&cache, "a", bytes(10, 1)).await;
		put(&cache, "huge", bytes(31, 9)).await;

		assert!(cache.get("huge").await.is_none());
		assert!(cache.get("a").await.is_some());
	}

	#[tokio::test]
	async fn replacing_an_entry_drops_its_old_file() {
		let dir = TempDir::new("cache-replace");
		let cache = ImageCache::new(dir.0.clone(), 1000);

		put(&cache, "a", bytes(10, 1)).await;
		cache
			.put("a", bytes(5, 2), "jpg", etag_of(&bytes(5, 2)))
			.await
			.unwrap_or_else(|e| panic!("{e}"));

		assert!(!dir.0.join(format!("{}.webp", hash_key("a"))).exists());
		let hit = cache.get("a").await.unwrap_or_else(|| panic!("a hit"));
		assert_eq!((hit.format.as_str(), hit.bytes.len()), ("jpg", 5));
		assert_eq!(cache.size().await, 5);
	}

	#[tokio::test]
	async fn refuses_formats_it_cannot_name() {
		let dir = TempDir::new("cache-format");
		let cache = ImageCache::new(dir.0.clone(), 1000);

		for format in ["", "WEBP", "svg+xml", "abcdefghijk"] {
			assert!(
				cache
					.put("a", bytes(1, 1), format, etag_of(b""))
					.await
					.is_err(),
				"{format}"
			);
		}
	}

	#[tokio::test]
	async fn a_restart_keeps_entries_cleans_temporaries_and_leaves_other_files() {
		let dir = TempDir::new("cache-restart");
		{
			let cache = ImageCache::new(dir.0.clone(), 1000);
			put(&cache, "a", bytes(10, 1)).await;
			put(&cache, "b", bytes(10, 2)).await;
		}

		let leftover = dir.0.join(format!("{}.webp.tmp", hash_key("c")));
		std::fs::write(&leftover, b"half").unwrap_or_else(|e| panic!("{e}"));
		let foreign = dir.0.join("notes.txt");
		std::fs::write(&foreign, b"keep me").unwrap_or_else(|e| panic!("{e}"));

		let cache = ImageCache::new(dir.0.clone(), 1000);
		assert_eq!(cache.len().await, 2);
		assert!(!leftover.exists());
		assert!(foreign.exists());
		let hit = cache.get("b").await.unwrap_or_else(|| panic!("b hit"));
		assert_eq!(hit.etag, etag_of(&bytes(10, 2)));
	}

	#[tokio::test]
	async fn a_restart_deletes_the_older_format_of_a_key_stored_twice() {
		let dir = TempDir::new("cache-two-formats");
		let name = hash_key("a");
		let (older, newer) = (
			dir.0.join(format!("{name}.webp")),
			dir.0.join(format!("{name}.avif")),
		);
		let write = |path: &Path, length: usize, age: u64| {
			std::fs::write(path, vec![7_u8; length]).unwrap_or_else(|e| panic!("{e}"));
			let modified = SystemTime::now() - std::time::Duration::from_secs(age);
			std::fs::File::options()
				.write(true)
				.open(path)
				.and_then(|file| file.set_modified(modified))
				.unwrap_or_else(|e| panic!("{e}"));
		};
		write(&older, 10, 60);
		write(&newer, 4, 1);

		let cache = ImageCache::new(dir.0.clone(), 1000);
		assert_eq!(cache.len().await, 1);
		assert_eq!(cache.size().await, 4);
		assert!(!older.exists(), "the displaced file is still on disk");
		assert!(newer.exists());
		let hit = cache.get("a").await.unwrap_or_else(|| panic!("a hit"));
		assert_eq!(hit.format, "avif");
	}

	#[tokio::test]
	async fn a_restart_over_budget_evicts_the_oldest_files() {
		let dir = TempDir::new("cache-restart-evict");
		{
			let cache = ImageCache::new(dir.0.clone(), 1000);
			put(&cache, "old", bytes(10, 1)).await;
		}
		// Modification times have at least millisecond resolution on the platforms we run on.
		tokio::time::sleep(std::time::Duration::from_millis(20)).await;
		{
			let cache = ImageCache::new(dir.0.clone(), 1000);
			put(&cache, "new", bytes(10, 2)).await;
		}

		let cache = ImageCache::new(dir.0.clone(), 15);
		assert!(cache.get("old").await.is_none());
		assert!(cache.get("new").await.is_some());
		assert!(!dir.0.join(format!("{}.webp", hash_key("old"))).exists());
	}

	#[tokio::test]
	async fn a_file_deleted_behind_its_back_is_a_miss() {
		let dir = TempDir::new("cache-deleted");
		let cache = ImageCache::new(dir.0.clone(), 1000);

		put(&cache, "a", bytes(10, 1)).await;
		std::fs::remove_file(dir.0.join(format!("{}.webp", hash_key("a"))))
			.unwrap_or_else(|e| panic!("{e}"));

		assert!(cache.get("a").await.is_none());
		assert_eq!(cache.size().await, 0);
	}
}
