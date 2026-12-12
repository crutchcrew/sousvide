//! Signed Invidious media URLs, ported from `server/invidious/media-urls.ts`: `/videoplayback`
//! relays, DASH manifests, and the auxiliary image and storyboard paths (`/vi`, `/ggpht`, `/sb`).
//!
//! The URL handling follows the WHATWG URL standard as Bun implements it: `searchParams.get` is the
//! first value, form-decoded, and every `set` or `delete` re-serializes the whole query as
//! `application/x-www-form-urlencoded`. The `url` and `form_urlencoded` crates implement the same
//! algorithms, so the URLs this module builds are byte-identical to the app's.

use url::Url;

use super::crypto::HmacKey;
use super::secrets::AuthSecrets;
use super::signed_url::{
	INVIDIOUS_MEDIA_INFO, INVIDIOUS_MEDIA_MAX_TTL_SECONDS, SignedValue, UrlSigner, exp_value,
};
use crate::js;

/// How long a signed `/videoplayback` URL lives at most (also capped by the upstream `expire`).
const TTL_SECONDS: i64 = 21_600;

/// Auxiliary URLs expire on a three-hour grid, two steps ahead, so a page's URLs stay cacheable.
const BUCKET_SECONDS: i64 = 10_800;

/// Parameters the relay sets or drops: they never reach googlevideo.
const OMIT: [&str; 8] = [
	"host", "svv", "sve", "svu", "svs", "local", "region", "title",
];

/// Why a media URL couldn't be built.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaUrlError {
	/// Not an `https://rr…googlevideo.com/videoplayback` URL, or not an `i.ytimg.com/sb/` storyboard.
	Invalid,
	/// The upstream URL's `expire` has passed.
	Expired,
}

impl std::fmt::Display for MediaUrlError {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.write_str(match self {
			Self::Invalid => "Invalid media URL",
			Self::Expired => "Expired media URL",
		})
	}
}

impl std::error::Error for MediaUrlError {}

/// A query as `URLSearchParams` holds it.
struct Query(Vec<(String, String)>);

impl Query {
	fn of(url: &Url) -> Self {
		Self(
			url.query_pairs()
				.map(|(key, value)| (key.into_owned(), value.into_owned()))
				.collect(),
		)
	}

	fn get(&self, name: &str) -> Option<&str> {
		self.0
			.iter()
			.find(|(key, _)| key == name)
			.map(|(_, value)| value.as_str())
	}

	fn count(&self, name: &str) -> usize {
		self.0.iter().filter(|(key, _)| key == name).count()
	}

	fn delete(&mut self, name: &str) {
		self.0.retain(|(key, _)| key != name);
	}

	/// `set`: replaces the first value and drops the others, or appends.
	fn set(&mut self, name: &str, value: &str) {
		match self.0.iter().position(|(key, _)| key == name) {
			Some(first) => {
				value.clone_into(&mut self.0[first].1);
				let mut index = 0;
				self.0.retain(|(key, _)| {
					index += 1;
					index - 1 == first || key != name
				});
			}
			None => self.0.push((name.to_owned(), value.to_owned())),
		}
	}

	/// Writes the pairs back, serialized; an empty list leaves no query at all.
	fn apply(&self, url: &mut Url) {
		if self.0.is_empty() {
			url.set_query(None);
		} else {
			let serialized = form_urlencoded::Serializer::new(String::new())
				.extend_pairs(&self.0)
				.finish();
			url.set_query(Some(&serialized));
		}
	}
}

/// `url.search`: `?` and the query, or nothing when there is none or it is empty.
fn search(url: &Url) -> String {
	match url.query() {
		Some(query) if !query.is_empty() => format!("?{query}"),
		_ => String::new(),
	}
}

fn is_media_host(host: &str) -> bool {
	host.strip_suffix(".googlevideo.com")
		.and_then(|name| name.strip_prefix("rr"))
		.is_some_and(|rest| {
			rest.bytes()
				.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
		})
}

/// `isVideoId`: eleven of `[A-Za-z0-9_-]`.
#[must_use]
pub fn is_video_id(id: &str) -> bool {
	id.len() == 11
		&& id
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// `Number(params.get(name))`: a missing parameter reads as `Number(null)`, which is 0.
fn number_param(query: &Query, name: &str) -> f64 {
	query.get(name).map_or(0.0, js::number)
}

/// The Invidious media URLs of one instance (`invidiousMediaSigner`).
#[derive(Debug)]
pub struct MediaUrls {
	signer: UrlSigner,
}

/// A verified `/videoplayback` request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedPlayback {
	/// The googlevideo URL to relay to.
	pub upstream: Url,
	pub video_id: String,
	/// The user the URL was signed for, if any.
	pub user_id: Option<String>,
}

impl MediaUrls {
	#[must_use]
	pub fn new(secrets: &AuthSecrets) -> Self {
		Self {
			signer: UrlSigner::new(
				secrets,
				INVIDIOUS_MEDIA_INFO,
				INVIDIOUS_MEDIA_MAX_TTL_SECONDS,
			),
		}
	}

	fn vp_signature(
		&self,
		query: &Query,
		exp: f64,
		signature: Option<&str>,
		now_s: i64,
	) -> Option<String> {
		let get = |name: &str| query.get(name).unwrap_or("");
		let sig = query
			.get("sig")
			.or_else(|| query.get("signature"))
			.unwrap_or("");
		let values = [
			SignedValue::Str("v1"),
			SignedValue::Str("vp"),
			SignedValue::Str(get("svv")),
			SignedValue::Int(exp_value(exp)?),
			SignedValue::Str(get("host")),
			SignedValue::Str(get("itag")),
			SignedValue::Str(get("id")),
			SignedValue::Str(sig),
			SignedValue::Str(get("svu")),
		];

		match signature {
			None => Some(self.signer.sign(&values)),
			Some(signature) => self
				.signer
				.verify(exp, &values, signature, now_s)
				.then(String::new),
		}
	}

	/// `videoplaybackUrl`: the instance's `/videoplayback` URL for a googlevideo URL, signed for
	/// `video_id` (and `user_id`, when given) until the upstream expiry or six hours, whichever is first.
	pub fn videoplayback_url(
		&self,
		origin: &str,
		upstream_url: &str,
		video_id: &str,
		user_id: Option<&str>,
		now_s: i64,
	) -> Result<String, MediaUrlError> {
		let upstream = Url::parse(upstream_url).map_err(|_| MediaUrlError::Invalid)?;

		if !upstream.host_str().is_some_and(is_media_host)
			|| upstream.scheme() != "https"
			|| upstream.path() != "/videoplayback"
			|| upstream.port().is_some()
			|| !upstream.username().is_empty()
			|| upstream.password().is_some()
		{
			return Err(MediaUrlError::Invalid);
		}

		let mut url = Url::parse(origin)
			.and_then(|origin| origin.join("/videoplayback"))
			.map_err(|_| MediaUrlError::Invalid)?;
		url.set_query(upstream.query());

		let mut query = Query::of(&url);

		for name in OMIT {
			query.delete(name);
		}

		let expire = number_param(&Query::of(&upstream), "expire");

		#[expect(
			clippy::cast_precision_loss,
			reason = "unix seconds stay far below 2^53"
		)]
		let now = now_s as f64;

		if !js::is_safe_integer(expire) || expire <= now {
			return Err(MediaUrlError::Expired);
		}

		#[expect(
			clippy::cast_possible_truncation,
			reason = "a safe integer converts exactly"
		)]
		let sve = (expire as i64).min(now_s + TTL_SECONDS);

		query.set("host", upstream.host_str().unwrap_or(""));
		query.set("svv", video_id);
		query.set("sve", &sve.to_string());

		if let Some(user) = user_id.filter(|user| !user.is_empty()) {
			query.set("svu", user);
		}

		#[expect(
			clippy::cast_precision_loss,
			reason = "unix seconds stay far below 2^53"
		)]
		let signature = self
			.vp_signature(&query, sve as f64, None, now_s)
			.unwrap_or_default();
		query.set("svs", &signature);
		query.apply(&mut url);

		Ok(url.into())
	}

	/// `verifyVideoplayback`: the upstream URL of a signed `/videoplayback` request, or `None`.
	#[must_use]
	pub fn verify_videoplayback(&self, url: &Url, now_s: i64) -> Option<VerifiedPlayback> {
		let query = Query::of(url);
		let video_id = query.get("svv")?;
		let host = query.get("host").unwrap_or("");

		if !is_video_id(video_id)
			|| !is_media_host(host)
			|| query.get("itag").unwrap_or("").is_empty()
			|| query.get("id").unwrap_or("").is_empty()
		{
			return None;
		}

		if query.0.iter().any(|(key, _)| query.count(key) != 1) {
			return None;
		}

		let exp = number_param(&query, "sve");
		self.vp_signature(&query, exp, Some(query.get("svs").unwrap_or("")), now_s)?;

		let mut upstream = Url::parse(&format!("https://{host}/videoplayback")).ok()?;
		upstream.set_query(url.query());
		let mut relayed = Query::of(&upstream);

		for name in OMIT {
			relayed.delete(name);
		}

		relayed.apply(&mut upstream);

		Some(VerifiedPlayback {
			upstream,
			video_id: video_id.to_owned(),
			user_id: query.get("svu").map(str::to_owned),
		})
	}

	fn dash_values(video_id: &str, exp: i64) -> [SignedValue<'_>; 4] {
		[
			SignedValue::Str("v1"),
			SignedValue::Str("dash"),
			SignedValue::Str(video_id),
			SignedValue::Int(exp),
		]
	}

	/// `dashManifestUrl`.
	pub fn dash_manifest_url(
		&self,
		origin: &str,
		video_id: &str,
		exp: i64,
	) -> Result<String, MediaUrlError> {
		let signature = self.signer.sign(&Self::dash_values(video_id, exp));
		let url = Url::parse(origin)
			.and_then(|origin| {
				origin.join(&format!(
					"/api/manifest/dash/id/{video_id}/{exp}/{signature}"
				))
			})
			.map_err(|_| MediaUrlError::Invalid)?;

		Ok(url.into())
	}

	/// `verifyDashManifest`: `exp` as the route parsed it.
	#[must_use]
	pub fn verify_dash_manifest(
		&self,
		video_id: &str,
		exp: f64,
		signature: &str,
		now_s: i64,
	) -> bool {
		is_video_id(video_id)
			&& exp_value(exp).is_some_and(|value| {
				self.signer
					.verify(exp, &Self::dash_values(video_id, value), signature, now_s)
			})
	}

	/// `auxClaims`: the path (any storyboard sheet of a level signs alike) and the query without `sigh`.
	fn aux_signature(&self, url: &Url, signature: Option<&str>, now_s: i64) -> Option<String> {
		let mut unsigned = url.clone();
		let mut query = Query::of(&unsigned);
		query.delete("sigh");
		query.apply(&mut unsigned);

		let exp = number_param(&Query::of(url), "sve");
		let path = unsigned.path();
		let path = if path.starts_with("/sb/") {
			sheet_agnostic(path)
		} else {
			path.to_owned()
		};
		let unsigned_search = search(&unsigned);

		let values = [
			SignedValue::Str("v1"),
			SignedValue::Str("aux"),
			SignedValue::Str(&path),
			SignedValue::Str(&unsigned_search),
		];

		match signature {
			None => Some(self.signer.sign(&values)),
			Some(signature) => self
				.signer
				.verify(exp, &values, signature, now_s)
				.then(String::new),
		}
	}

	/// `auxUrl`: `path` on the instance, signed until the second three-hour boundary from now.
	pub fn aux_url(&self, origin: &str, path: &str, now_s: i64) -> Result<String, MediaUrlError> {
		let mut url = Url::parse(origin)
			.and_then(|origin| origin.join(path))
			.map_err(|_| MediaUrlError::Invalid)?;
		let mut query = Query::of(&url);
		query.set(
			"sve",
			&((now_s.div_euclid(BUCKET_SECONDS) + 2) * BUCKET_SECONDS).to_string(),
		);
		query.apply(&mut url);

		let signature = self.aux_signature(&url, None, now_s).unwrap_or_default();
		query.set("sigh", &signature);
		query.apply(&mut url);

		Ok(url.into())
	}

	/// [`aux_url`](Self::aux_url) for the many links of one answer, at one origin and time.
	#[must_use]
	pub fn aux_signer<'a>(&'a self, origin: &'a str, now_s: i64) -> AuxSigner<'a> {
		let prefix = Url::parse(origin)
			.ok()
			.filter(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
			.map(|url| url[..url::Position::BeforePath].to_owned());

		AuxSigner {
			urls: self,
			origin,
			now_s,
			prefix,
			search: format!(
				"?sve={}",
				(now_s.div_euclid(BUCKET_SECONDS) + 2) * BUCKET_SECONDS
			),
			key: self.signer.signing_key(),
			input: String::new(),
		}
	}

	/// `verifyAuxUrl`: exactly one `sve` and one `sigh`, and the signature holds.
	#[must_use]
	pub fn verify_aux_url(&self, url: &Url, now_s: i64) -> bool {
		let query = Query::of(url);

		query.count("sve") == 1
			&& query.count("sigh") == 1
			&& self
				.aux_signature(url, Some(query.get("sigh").unwrap_or("")), now_s)
				.is_some()
	}

	/// `storyboardUrl`: an `i.ytimg.com/sb/` storyboard as a signed `/sb/<host>/…` path, YouTube's
	/// own `sigh` kept as `sbsigh`.
	pub fn storyboard_url(
		&self,
		origin: &str,
		source: &str,
		now_s: i64,
	) -> Result<String, MediaUrlError> {
		let url = Url::parse(source).map_err(|_| MediaUrlError::Invalid)?;
		let host = url.host_str().unwrap_or("");
		let ytimg = host
			.strip_suffix(".ytimg.com")
			.and_then(|name| name.strip_prefix('i'))
			.is_some_and(|digit| {
				digit.is_empty()
					|| (digit.len() == 1 && digit.bytes().all(|byte| byte.is_ascii_digit()))
			});

		if !ytimg || !url.path().starts_with("/sb/") {
			return Err(MediaUrlError::Invalid);
		}

		let first_label = host.split('.').next().unwrap_or("");
		let mut path = Url::parse(origin)
			.and_then(|origin| origin.join(&format!("/sb/{first_label}/{}", &url.path()[4..])))
			.map_err(|_| MediaUrlError::Invalid)?;
		path.set_query(url.query());

		let mut query = Query::of(&path);
		let sigh = query.get("sigh").map(str::to_owned);
		query.delete("sigh");

		if let Some(sigh) = sigh {
			query.set("sbsigh", &sigh);
		}

		query.apply(&mut path);

		self.aux_url(origin, &format!("{}{}", path.path(), search(&path)), now_s)
	}
}

/// [`MediaUrls::aux_url`] for many paths at one origin and time (a page of avatars): the origin is
/// parsed, the expiry worked out and the key's padded blocks hashed once, and the URL of a
/// [plain path](is_plain_path) is written out directly, as the `url` crate would serialize it.
/// Any other path, or an origin that isn't `http(s)://host`, takes `aux_url`. Both give the same
/// URL (the tests compare them).
pub struct AuxSigner<'a> {
	urls: &'a MediaUrls,
	origin: &'a str,
	now_s: i64,
	/// `scheme://host[:port]`: what joining a path-absolute path keeps of the origin.
	prefix: Option<String>,
	/// `?sve=<expiry>`, the query before it is signed.
	search: String,
	key: Option<HmacKey>,
	/// The signed input, reused from one path to the next.
	input: String,
}

impl AuxSigner<'_> {
	/// Whether [`sign`](Self::sign) writes plain paths out itself.
	#[must_use]
	pub fn is_direct(&self) -> bool {
		self.prefix.is_some()
	}

	/// `auxUrl(origin, path, now)`.
	pub fn sign(&mut self, path: &str) -> Result<String, MediaUrlError> {
		use base64::Engine as _;

		let Some(prefix) = self.prefix.as_deref().filter(|_| is_plain_path(path)) else {
			return self.urls.aux_url(self.origin, path, self.now_s);
		};

		// `JSON.stringify(['v1', 'aux', path, search])`: a plain path needs no escape
		self.input.clear();
		self.input.push_str(r#"["v1","aux",""#);
		self.input.push_str(path);
		self.input.push_str(r#"",""#);
		self.input.push_str(&self.search);
		self.input.push_str(r#""]"#);

		let mut url = String::with_capacity(prefix.len() + path.len() + self.search.len() + 49);
		url.push_str(prefix);
		url.push_str(path);
		url.push_str(&self.search);
		url.push_str("&sigh=");

		// No secret signs as the empty string, as `UrlSigner::sign` does
		if let Some(key) = &self.key {
			base64::engine::general_purpose::URL_SAFE_NO_PAD
				.encode_string(key.sign(self.input.as_bytes()), &mut url);
		}

		Ok(url)
	}
}

/// A path the WHATWG URL parser keeps byte for byte when it is joined to an `http(s)` origin:
/// path-absolute (one leading `/`), no dot segment, and only bytes no state of the parser touches
/// (no `%`, `\`, `?`, `#`, space, control or non-ASCII byte). A storyboard path (`/sb/`) is signed
/// without its sheet number, so it isn't plain either.
#[must_use]
pub fn is_plain_path(path: &str) -> bool {
	let Some(rest) = path.strip_prefix('/') else {
		return false;
	};

	!rest.starts_with('/')
		&& !path.starts_with("/sb/")
		&& rest.split('/').all(|segment| {
			segment != "."
				&& segment != ".."
				&& segment.bytes().all(|byte| {
					byte.is_ascii_alphanumeric() || b"-._~!$&'()*+,;=:@".contains(&byte)
				})
		})
}

/// `/\/M(?:\d+|\$M)\.jpg$/` replaced by `/M$M.jpg`.
fn sheet_agnostic(path: &str) -> String {
	let Some(stem) = path.strip_suffix(".jpg") else {
		return path.to_owned();
	};

	let Some(slash) = stem.rfind("/M") else {
		return path.to_owned();
	};

	let sheet = &stem[slash + 2..];
	let matches =
		sheet == "$M" || (!sheet.is_empty() && sheet.bytes().all(|byte| byte.is_ascii_digit()));

	if matches {
		format!("{}/M$M.jpg", &stem[..slash])
	} else {
		path.to_owned()
	}
}
