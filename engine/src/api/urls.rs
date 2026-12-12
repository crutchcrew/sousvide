//! The links API responses carry: avatars through the instance (`userPictureUrl`,
//! `authorThumbnails`, `signedAvatarUrl`), signed as `auxUrl` signs them.

use url::Url;

use super::error::HttpError;
use crate::auth::media_url::MediaUrls;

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

	#[test]
	fn size_suffix_is_the_first_of_the_last_segment() {
		assert_eq!(size_suffix_start("/a=s1/b=x=s88-c"), Some(9));
		assert_eq!(size_suffix_start("/a=s88/b"), None);
		assert_eq!(size_suffix_start("/a=sx"), None);
	}
}
