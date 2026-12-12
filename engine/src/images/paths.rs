//! Which image route a path names, and the path rules each route applies, ported from the Astro
//! pages (`src/pages/{vi,ggpht,img,avatars}`), `server/invidious/image-routes.ts`, `server/image.ts`
//! and `isVideoId` / `isThumbnailFile` in `server/youtube.ts`.
//!
//! [`route`] is deliberately narrow: it names a route only for the plain form of each path, the one
//! the app renders. Anything else (a trailing slash, a percent-encoded byte Astro would decode, an
//! empty segment) is left to Bun, which then answers exactly as before, so the engine never has to
//! reproduce Astro's router in its corners.

use crate::auth::media_url::is_video_id;

/// An image route the engine serves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageRoute<'a> {
	/// `/_image`, Astro's image endpoint (`server/image-endpoint.ts`).
	Transform,
	/// `/vi/[id]/[file]`: an `i.ytimg.com` thumbnail (Invidious-compatible, signed or open).
	Thumbnail { id: &'a str, file: &'a str },
	/// `/ggpht/[...path]`: a `yt3.ggpht.com` image (Invidious-compatible).
	Ggpht { path: &'a str },
	/// `/img/[id]/[filename]`: an `i.ytimg.com` thumbnail for the app's own pages.
	ImgThumbnail { id: &'a str, filename: &'a str },
	/// `/img/usr/[...path]`: a `yt3.ggpht.com` image (channel avatars and banners).
	ImgUser { path: &'a str },
	/// `/avatars/[userId]/[etag].webp`: a stored user avatar.
	Avatar { user_id: &'a str, etag: &'a str },
}

impl ImageRoute<'_> {
	/// The Astro `routePattern`, which labels the request metrics.
	#[must_use]
	pub fn pattern(&self) -> &'static str {
		match self {
			Self::Transform => "/_image",
			Self::Thumbnail { .. } => "/vi/[id]/[file]",
			Self::Ggpht { .. } => "/ggpht/[...path]",
			Self::ImgThumbnail { .. } => "/img/[id]/[filename]",
			Self::ImgUser { .. } => "/img/usr/[...path]",
			Self::Avatar { .. } => "/avatars/[userId]/[etag].webp",
		}
	}
}

/// Two non-empty segments and nothing after them.
fn two_segments(rest: &str) -> Option<(&str, &str)> {
	let (first, second) = rest.split_once('/')?;

	(!first.is_empty() && !second.is_empty() && !second.contains('/')).then_some((first, second))
}

/// A rest parameter: non-empty, with no trailing slash (Astro strips one; Bun handles that form).
fn rest_parameter(rest: &str) -> Option<&str> {
	(!rest.is_empty() && !rest.ends_with('/')).then_some(rest)
}

/// The image route `path` names, if the engine serves it.
#[must_use]
pub fn route(path: &str) -> Option<ImageRoute<'_>> {
	// Astro decodes parameters, and how it treats an empty segment is its business; the app renders
	// neither form.
	if path.contains('%') || path.contains("//") {
		return None;
	}

	if path == "/_image" {
		return Some(ImageRoute::Transform);
	}

	if let Some(rest) = path.strip_prefix("/vi/") {
		let (id, file) = two_segments(rest)?;
		return Some(ImageRoute::Thumbnail { id, file });
	}

	if let Some(rest) = path.strip_prefix("/ggpht/") {
		return rest_parameter(rest).map(|path| ImageRoute::Ggpht { path });
	}

	if let Some(rest) = path.strip_prefix("/img/usr/") {
		return rest_parameter(rest).map(|path| ImageRoute::ImgUser { path });
	}

	if let Some(rest) = path.strip_prefix("/img/") {
		let (id, filename) = two_segments(rest)?;
		// `/img/usr/<one segment>` is the rest route's: a static segment outranks a parameter.
		return (id != "usr").then_some(ImageRoute::ImgThumbnail { id, filename });
	}

	if let Some(rest) = path.strip_prefix("/avatars/") {
		let (user_id, file) = two_segments(rest)?;
		let etag = file.strip_suffix(".webp").filter(|etag| !etag.is_empty())?;
		return Some(ImageRoute::Avatar { user_id, etag });
	}

	None
}

/// `isThumbnailFile`: `/^(default|mqdefault|hqdefault|sddefault|maxresdefault|hq720)\.(jpg|webp)$/`.
#[must_use]
pub fn is_thumbnail_file(name: &str) -> bool {
	let Some((stem, extension)) = name.rsplit_once('.') else {
		return false;
	};

	matches!(
		stem,
		"default" | "mqdefault" | "hqdefault" | "sddefault" | "maxresdefault" | "hq720"
	) && matches!(extension, "jpg" | "webp")
}

/// The Invidious thumbnail names: `isThumbnailFile`, or a numbered frame
/// (`/^(?:[123]|mq[123]|maxres[123])\.jpg$/u`), after the aliases `maxres.jpg`, `start.jpg`,
/// `middle.jpg` and `end.jpg`. `None` for any other name.
#[must_use]
pub fn invidious_thumbnail_file(file: &str) -> Option<&str> {
	let file = match file {
		"maxres.jpg" => "maxresdefault.jpg",
		"start.jpg" => "1.jpg",
		"middle.jpg" => "2.jpg",
		"end.jpg" => "3.jpg",
		other => other,
	};

	let frame = file.strip_suffix(".jpg").is_some_and(|stem| {
		let digit = stem
			.strip_prefix("maxres")
			.or_else(|| stem.strip_prefix("mq"))
			.unwrap_or(stem);
		matches!(digit, "1" | "2" | "3")
	});

	(is_thumbnail_file(file) || frame).then_some(file)
}

/// `getThumbnailUrl`: `https://i.ytimg.com/vi[_webp]/<id>/<file>`.
#[must_use]
pub fn thumbnail_url(id: &str, file: &str) -> String {
	// Exact, as `filename.endsWith('.webp')`: the names were validated in lowercase.
	let folder = if file.as_bytes().ends_with(b".webp") {
		"vi_webp"
	} else {
		"vi"
	};

	format!("https://i.ytimg.com/{folder}/{id}/{file}")
}

/// A character of `\w` without the `v` or `i` flags: ASCII letters, digits and `_`.
fn is_word(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_'
}

/// The Invidious `/ggpht` rule: `/^[\w/=,-]+$/u` and no `..`.
#[must_use]
pub fn is_invidious_ggpht_path(path: &str) -> bool {
	!path.is_empty()
		&& path
			.bytes()
			.all(|byte| is_word(byte) || matches!(byte, b'/' | b'=' | b',' | b'-'))
		&& !path.contains("..")
}

/// The `/img/usr` rule: `/^[\w\-=.]+(\/[\w\-=.]+)*$/` and no segment made only of dots.
#[must_use]
pub fn is_user_image_path(path: &str) -> bool {
	path.split('/').all(|segment| {
		!segment.is_empty()
			&& segment
				.bytes()
				.all(|byte| is_word(byte) || matches!(byte, b'-' | b'=' | b'.'))
			&& !segment.bytes().all(|byte| byte == b'.')
	})
}

/// `/img/[id]/[filename]`: a video id and a thumbnail name.
#[must_use]
pub fn is_img_thumbnail(id: &str, filename: &str) -> bool {
	is_video_id(id) && is_thumbnail_file(filename)
}

/// The avatar route's `USER_ID` (`/^[a-z0-9]{16}$/u`).
#[must_use]
pub fn is_avatar_user_id(id: &str) -> bool {
	id.len() == 16
		&& id
			.bytes()
			.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

/// The avatar route's `ETAG` (`/^[0-9a-f]{16}$/u`).
#[must_use]
pub fn is_avatar_etag(etag: &str) -> bool {
	etag.len() == 16
		&& etag
			.bytes()
			.all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn routes_are_matched_in_their_plain_form_only() {
		assert_eq!(route("/_image"), Some(ImageRoute::Transform));
		assert_eq!(route("/_image/"), None);
		assert_eq!(
			route("/vi/dQw4w9WgXcQ/hqdefault.jpg"),
			Some(ImageRoute::Thumbnail {
				id: "dQw4w9WgXcQ",
				file: "hqdefault.jpg"
			})
		);
		assert_eq!(route("/vi/dQw4w9WgXcQ/hqdefault.jpg/"), None);
		assert_eq!(route("/vi/dQw4w9WgXcQ"), None);
		assert_eq!(route("/vi//x.jpg"), None);
		assert_eq!(route("/vi/a/b/c"), None);
		assert_eq!(
			route("/ggpht/ytc/abc=s88"),
			Some(ImageRoute::Ggpht {
				path: "ytc/abc=s88"
			})
		);
		assert_eq!(route("/ggpht/"), None);
		assert_eq!(route("/ggpht/a/"), None);
		assert_eq!(route("/ggpht/a//b"), None);
		assert_eq!(route("/img/usr/a//b"), None);
		assert_eq!(
			route("/img/usr/ytc/abc=s88"),
			Some(ImageRoute::ImgUser {
				path: "ytc/abc=s88"
			})
		);
		assert_eq!(
			route("/img/usr/one"),
			Some(ImageRoute::ImgUser { path: "one" })
		);
		assert_eq!(
			route("/img/dQw4w9WgXcQ/mqdefault.jpg"),
			Some(ImageRoute::ImgThumbnail {
				id: "dQw4w9WgXcQ",
				filename: "mqdefault.jpg"
			})
		);
		assert_eq!(
			route("/avatars/abcdefghijklmnop/0123456789abcdef.webp"),
			Some(ImageRoute::Avatar {
				user_id: "abcdefghijklmnop",
				etag: "0123456789abcdef"
			})
		);
		assert_eq!(route("/avatars/abcdefghijklmnop/x.png"), None);
		assert_eq!(route("/avatars/abcdefghijklmnop/.webp"), None);
		assert_eq!(route("/vi/%64Qw4w9WgXcQ/hqdefault.jpg"), None);
		assert_eq!(route("/watch"), None);
	}

	#[test]
	fn thumbnail_files() {
		for name in [
			"default.jpg",
			"mqdefault.webp",
			"hqdefault.jpg",
			"sddefault.jpg",
			"maxresdefault.jpg",
			"hq720.webp",
		] {
			assert!(is_thumbnail_file(name), "{name}");
		}

		for name in [
			"oardefault.jpg",
			"hqdefault.png",
			"hqdefault",
			".jpg",
			"x.hqdefault.jpg",
		] {
			assert!(!is_thumbnail_file(name), "{name}");
		}
	}

	#[test]
	fn invidious_aliases_and_frames() {
		assert_eq!(
			invidious_thumbnail_file("maxres.jpg"),
			Some("maxresdefault.jpg")
		);
		assert_eq!(invidious_thumbnail_file("start.jpg"), Some("1.jpg"));
		assert_eq!(invidious_thumbnail_file("middle.jpg"), Some("2.jpg"));
		assert_eq!(invidious_thumbnail_file("end.jpg"), Some("3.jpg"));
		assert_eq!(invidious_thumbnail_file("mq2.jpg"), Some("mq2.jpg"));
		assert_eq!(invidious_thumbnail_file("maxres3.jpg"), Some("maxres3.jpg"));
		assert_eq!(invidious_thumbnail_file("hq1.jpg"), None);
		assert_eq!(invidious_thumbnail_file("4.jpg"), None);
		assert_eq!(invidious_thumbnail_file("1.webp"), None);
	}

	#[test]
	fn thumbnail_urls_pick_the_folder_by_extension() {
		assert_eq!(
			thumbnail_url("dQw4w9WgXcQ", "hqdefault.jpg"),
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
		);
		assert_eq!(
			thumbnail_url("dQw4w9WgXcQ", "hqdefault.webp"),
			"https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/hqdefault.webp"
		);
	}

	#[test]
	fn ggpht_paths() {
		assert!(is_invidious_ggpht_path(
			"ytc/AIdro_k=s88-c-k-c0x00ffffff-no-rj"
		));
		assert!(is_invidious_ggpht_path("a,b/c"));
		assert!(!is_invidious_ggpht_path("a/../b"));
		assert!(!is_invidious_ggpht_path("a.b"));
		assert!(!is_invidious_ggpht_path(""));
		assert!(!is_invidious_ggpht_path("a b"));
	}

	#[test]
	fn user_image_paths() {
		assert!(is_user_image_path("ytc/AIdro_k=s88-c-k.c0x00ffffff-no-rj"));
		assert!(is_user_image_path("a.b/c"));
		assert!(!is_user_image_path("a/../b"));
		assert!(!is_user_image_path("./b"));
		assert!(!is_user_image_path("a//b"));
		assert!(!is_user_image_path("a,b"));
		assert!(!is_user_image_path(""));
	}

	#[test]
	fn avatar_ids() {
		assert!(is_avatar_user_id("abcdefghijklmn09"));
		assert!(!is_avatar_user_id("ABCDEFGHIJKLMN09"));
		assert!(!is_avatar_user_id("short"));
		assert!(is_avatar_etag("0123456789abcdef"));
		assert!(!is_avatar_etag("0123456789abcdeg"));
	}
}
