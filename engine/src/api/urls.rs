//! The links API responses carry: avatars through the instance (`userPictureUrl`,
//! `authorThumbnails`, `signedAvatarUrl`), signed as `auxUrl` signs them.

use url::Url;

use super::error::HttpError;
use crate::auth::media_url::{AuxSigner, MediaUrls, is_plain_path};

/// `USER_PICTURES_HOSTS`.
const USER_PICTURES_HOSTS: [&str; 2] = ["yt3.ggpht.com", "yt3.googleusercontent.com"];

/// `PARAMS_SUFFIX` (`/[=][^/]*$/`): where the last segment's `=…` parameters start.
fn params_suffix_start(path: &str) -> Option<usize> {
	let segment = path.rfind('/').map_or(0, |slash| slash + 1);

	path[segment..].find('=').map(|at| segment + at)
}

/// Where `/[=]s\d+[^/]*$/` matches: the first `=s<digit>` of the last segment.
fn size_suffix_start(path: &str) -> Option<usize> {
	let segment = path.rfind('/').map_or(0, |slash| slash + 1);
	let bytes = path.as_bytes();

	(segment..bytes.len()).find(|&at| {
		bytes[at] == b'='
			&& bytes.get(at + 1) == Some(&b's')
			&& bytes.get(at + 2).is_some_and(u8::is_ascii_digit)
	})
}

/// `userPictureUrl(url, size)`: a YouTube avatar or banner as the `/img/usr` proxy path, or `None`
/// for any other host.
#[must_use]
pub fn user_picture_url(url: &str, size: u32) -> Option<String> {
	if url.is_empty() {
		return None;
	}

	let parsed = Url::parse("https://yt3.ggpht.com").ok()?.join(url).ok()?;

	if !USER_PICTURES_HOSTS.contains(&parsed.host_str()?) {
		return None;
	}

	let pathname = parsed.path();
	let (path, params) = match params_suffix_start(pathname) {
		Some(at) => pathname.split_at(at),
		None => (pathname, ""),
	};
	let banner = params
		.strip_prefix("=w")
		.is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()));
	let suffix = if banner {
		format!("=w{size}")
	} else {
		format!("=s{size}-c-k-c0x00ffffff-no-rj")
	};

	Some(format!("/img/usr{path}{suffix}"))
}

/// `authorThumbnails(origin, image, now)` at one size (the app's sizes are 32, 48, 76, 100, 176
/// and 512): the avatar through `/ggpht`, signed. `None` for no image.
pub fn author_thumbnail(
	urls: &MediaUrls,
	origin: &str,
	image: Option<&str>,
	size: u32,
	now_s: i64,
) -> Result<Option<String>, HttpError> {
	let Some(image) = image.filter(|image| !image.is_empty()) else {
		return Ok(None);
	};

	let proxied = if image.starts_with("http:") || image.starts_with("https:") {
		user_picture_url(image, 88).unwrap_or_else(|| image.to_owned())
	} else {
		image.to_owned()
	};
	let source = Url::parse(origin)
		.and_then(|origin| origin.join(&proxied))
		.map_err(HttpError::internal)?;
	let pathname = source.path();
	let path = pathname.strip_prefix("/img/usr").unwrap_or(pathname);
	let path = path.strip_prefix("/ggpht").unwrap_or(path);
	let clean = size_suffix_start(path).map_or(path, |at| &path[..at]);

	urls.aux_url(origin, &format!("/ggpht{clean}=s{size}"), now_s)
		.map(Some)
		.map_err(HttpError::internal)
}

/// `signedAvatarUrl(image, { origin, now })`: the 176-pixel avatar, or `None`.
pub fn signed_avatar_url(
	urls: &MediaUrls,
	origin: &str,
	image: Option<&str>,
	now_s: i64,
) -> Result<Option<String>, HttpError> {
	author_thumbnail(urls, origin, image, 176, now_s)
}

/// [`author_thumbnail`] for every avatar of one answer (`GET /api/subscriptions` signs 300): the
/// links go through one [`AuxSigner`], and an avatar on YouTube's picture hosts (or already a
/// proxy path) whose path is [plain](is_plain_path) skips the URL parses, its `/ggpht` path worked
/// out on the string. Anything else takes `author_thumbnail`; both give the same link.
pub struct Avatars<'a> {
	signer: AuxSigner<'a>,
	urls: &'a MediaUrls,
	origin: &'a str,
	now_s: i64,
	/// The `/ggpht` path being signed, reused.
	path: String,
}

/// The YouTube picture hosts as `userPictureUrl`'s base URL reads them, with no port, user or
/// other part between the host and the path.
const PICTURE_PREFIXES: [&str; 4] = [
	"https://yt3.ggpht.com/",
	"https://yt3.googleusercontent.com/",
	"http://yt3.ggpht.com/",
	"http://yt3.googleusercontent.com/",
];

impl<'a> Avatars<'a> {
	#[must_use]
	pub fn new(urls: &'a MediaUrls, origin: &'a str, now_s: i64) -> Self {
		Self {
			signer: urls.aux_signer(origin, now_s),
			urls,
			origin,
			now_s,
			path: String::new(),
		}
	}

	/// `authorThumbnails(origin, image, now)` at one size.
	pub fn thumbnail(
		&mut self,
		image: Option<&str>,
		size: u32,
	) -> Result<Option<String>, HttpError> {
		let Some(image) = image.filter(|image| !image.is_empty()) else {
			return Ok(None);
		};

		if !self.signer.is_direct() || !plain_ggpht_path(image, size, &mut self.path) {
			return author_thumbnail(self.urls, self.origin, Some(image), size, self.now_s);
		}

		self.signer
			.sign(&self.path)
			.map(Some)
			.map_err(HttpError::internal)
	}

	/// `signedAvatarUrl(image, { origin, now })`.
	pub fn signed(&mut self, image: Option<&str>) -> Result<Option<String>, HttpError> {
		self.thumbnail(image, 176)
	}
}

/// The `/ggpht…=s<size>` path [`author_thumbnail`] signs for `image`, written into `out`, when
/// every URL it parses on the way is plain: then each parse keeps its input's path as is, and the
/// path can be worked out on the strings. `false` (and `out` unspecified) otherwise.
fn plain_ggpht_path(image: &str, size: u32, out: &mut String) -> bool {
	use std::fmt::Write as _;

	out.clear();
	out.push_str("/ggpht");

	if let Some(prefix) = PICTURE_PREFIXES
		.iter()
		.find(|prefix| image.starts_with(**prefix))
	{
		// `userPictureUrl(image, 88)` is `/img/usr<path><suffix>`; the `/img/usr` comes off again
		let pathname = &image[prefix.len() - 1..];

		if !is_plain_path(pathname) {
			return false;
		}

		let (path, params) = match params_suffix_start(pathname) {
			Some(at) => pathname.split_at(at),
			None => (pathname, ""),
		};
		let banner = params
			.strip_prefix("=w")
			.is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()));

		// The suffix starts with `=`, so only the path itself can start with `/ggpht`
		out.push_str(path.strip_prefix("/ggpht").unwrap_or(path));
		out.push_str(if banner {
			"=w88"
		} else {
			"=s88-c-k-c0x00ffffff-no-rj"
		});
	} else if image.starts_with("http:") || image.starts_with("https:") || !is_plain_path(image) {
		// Another host's picture, or a path the parser would change
		return false;
	} else {
		let path = image.strip_prefix("/img/usr").unwrap_or(image);
		out.push_str(path.strip_prefix("/ggpht").unwrap_or(path));
	}

	if let Some(at) = size_suffix_start(&out[6..]) {
		out.truncate(6 + at);
	}

	// Writing to a `String` can't fail
	let _ = write!(out, "=s{size}");

	true
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn user_pictures_become_proxy_paths() {
		assert_eq!(
			user_picture_url("https://yt3.ggpht.com/abc=s88-c-k-c0x00ffffff-no-rj", 88).as_deref(),
			Some("/img/usr/abc=s88-c-k-c0x00ffffff-no-rj")
		);
		assert_eq!(
			user_picture_url("https://yt3.googleusercontent.com/x/y=w1060-fcrop", 88).as_deref(),
			Some("/img/usr/x/y=w88")
		);
		assert_eq!(
			user_picture_url("https://yt3.ggpht.com/plain", 176).as_deref(),
			Some("/img/usr/plain=s176-c-k-c0x00ffffff-no-rj")
		);
		assert_eq!(user_picture_url("https://example.com/a.png", 88), None);
		assert_eq!(user_picture_url("", 88), None);
	}

	fn media_urls() -> MediaUrls {
		let secrets = crate::auth::secrets::AuthSecrets::new(vec!["x".repeat(32)])
			.unwrap_or_else(|error| panic!("{error}"));
		MediaUrls::new(&secrets)
	}

	const ORIGINS: [&str; 7] = [
		"http://sousvide.test",
		"https://example.org:8443",
		"http://127.0.0.1:19510",
		"http://user:pw@host.test",
		"https://example.org/base/path?q#f",
		"HTTPS://Example.ORG",
		"not a url",
	];

	const TIMES: [i64; 3] = [0, 1_765_000_000, -5];

	#[test]
	fn the_aux_signer_signs_as_aux_url() {
		let urls = media_urls();
		let paths = [
			"/ggpht/x=s176",
			"/vi/dQw4w9WgXcQ/hqdefault.jpg",
			"/sb/i9/x/M3.jpg",
			"/sb/i9/x/M3.jpg?sigh=a",
			"/a?b=c",
			"/a?",
			"/a#f",
			"/a b",
			"/é",
			"/%41",
			"/%2e%2e/x",
			"//x",
			"x",
			"",
			"/",
			"/a/../b",
			"/.",
			"/a/.",
			"/a/..",
			"/.a/..b/...",
			"/~!$&'()*+,;=:@-._",
			"/a\\b",
			"/a|b",
			"/a^b",
			"/a`b",
			"/a{b}",
			"/a\"b",
			"/a<b>",
			"/a\tb",
			"/a\nb",
			"/a//b",
		];

		for origin in ORIGINS {
			for now_s in TIMES {
				let mut signer = urls.aux_signer(origin, now_s);

				for path in paths {
					assert_eq!(
						signer.sign(path),
						urls.aux_url(origin, path, now_s),
						"{origin} {path:?}"
					);
				}
			}
		}
	}

	#[test]
	fn avatars_are_signed_as_author_thumbnail_signs_them() {
		let urls = media_urls();
		let mut images: Vec<String> = [
			"https://yt3.ggpht.com/ytc/benchUC0000000000000000000001=s88-c-k-c0x00ffffff-no-rj",
			"https://yt3.googleusercontent.com/x/y=w1060-fcrop",
			"https://yt3.googleusercontent.com/x/y=w1060-fcrop=s5",
			"https://yt3.ggpht.com/plain",
			"https://yt3.ggpht.com/a=s1/b=x=s88-c",
			"https://yt3.ggpht.com/ggpht/a=s88",
			"https://yt3.ggpht.com/ggpht=s88",
			"https://yt3.ggpht.com/ggphtx",
			"https://yt3.ggpht.com/img/usr/a",
			"https://yt3.ggpht.com/",
			"https://yt3.ggpht.com/=w100",
			"https://yt3.ggpht.com/a=w100-c",
			"https://yt3.ggpht.com/a=wx",
			"https://yt3.ggpht.com/a=s",
			"https://yt3.ggpht.com",
			"https://YT3.ggpht.com/x",
			"https://yt3.ggpht.com:443/x",
			"https://yt3.ggpht.com:8443/x",
			"https://yt3.ggpht.com@evil.test/x",
			"https://yt3.ggpht.com.evil.test/x",
			"https://yt3.ggpht.com/a/../b=s88",
			"https://yt3.ggpht.com/a/./b",
			"https://yt3.ggpht.com/a/..",
			"https://yt3.ggpht.com/%2e%2e/x",
			"https://yt3.ggpht.com/a b",
			"https://yt3.ggpht.com/é=s88",
			"https://yt3.ggpht.com/a?x=1",
			"https://yt3.ggpht.com/a?x=1=s5",
			"https://yt3.ggpht.com/a#f",
			"https://yt3.ggpht.com/a\\b",
			"https://yt3.ggpht.com//double",
			"https://yt3.ggpht.com/a//b=s9-c",
			"https://yt3.ggpht.com/a'b(c)*!$&+,;:@~=s88",
			"http://yt3.ggpht.com/x=s88",
			"http://yt3.googleusercontent.com/x=w5",
			"https:yt3.ggpht.com/x",
			"https://example.com/a.png",
			"https://example.com/img/usr/a=s5",
			"http://localhost/ggpht/a",
			"/img/usr/abc=s88-c-k",
			"/img/usr/abc=w88",
			"/ggpht/abc=s48",
			"/img/usr/ggpht/abc",
			"/img/usrX",
			"/img/usr",
			"/vi/abc/hq.jpg",
			"/sb/i9/x/M1.jpg",
			"relative/path=s5",
			"//evil.test/x",
			"/a/..=s88",
			"/a/%41",
			"/",
			"/=s88",
			"/x=sx=s1",
			"/a?b",
			"data:image/png;base64,xx",
			"javascript:alert(1)",
			" /x",
		]
		.map(str::to_owned)
		.to_vec();
		// The seeded avatars `bench/lib/areas/subscriptions.ts` signs
		images.extend((0..50).map(|index| {
			format!("https://yt3.ggpht.com/ytc/benchUC{index:022}=s88-c-k-c0x00ffffff-no-rj")
		}));

		for origin in ORIGINS {
			for now_s in TIMES {
				let mut avatars = Avatars::new(&urls, origin, now_s);

				for image in images.iter().map(String::as_str).chain(["", "x"]) {
					for size in [32, 48, 76, 100, 176, 512] {
						assert_eq!(
							avatars.thumbnail(Some(image), size),
							author_thumbnail(&urls, origin, Some(image), size, now_s),
							"{origin} {image:?} {size}"
						);
					}

					assert_eq!(
						avatars.signed(Some(image)),
						signed_avatar_url(&urls, origin, Some(image), now_s),
					);
				}

				assert_eq!(avatars.signed(None), Ok(None));
			}
		}
	}

	#[test]
	fn the_seeded_avatars_take_the_direct_path() {
		let mut path = String::new();
		assert!(plain_ggpht_path(
			"https://yt3.ggpht.com/ytc/benchUC0000000000000000000001=s88-c-k-c0x00ffffff-no-rj",
			176,
			&mut path
		));
		assert_eq!(path, "/ggpht/ytc/benchUC0000000000000000000001=s176");
		assert!(!plain_ggpht_path(
			"https://yt3.ggpht.com/%41",
			176,
			&mut path
		));
		assert!(is_plain_path(
			"/ggpht/ytc/benchUC0000000000000000000001=s176"
		));
		assert!(
			media_urls()
				.aux_signer("http://sousvide.test", 0)
				.is_direct()
		);
		assert!(!media_urls().aux_signer("not a url", 0).is_direct());
	}

	#[test]
	fn size_suffix_is_the_first_of_the_last_segment() {
		assert_eq!(size_suffix_start("/a=s1/b=x=s88-c"), Some(9));
		assert_eq!(size_suffix_start("/a=s88/b"), None);
		assert_eq!(size_suffix_start("/a=sx"), None);
	}
}
