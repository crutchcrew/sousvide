//! The `/_image` query, as `server/image-endpoint.ts` judges it: Astro's `parseURL`, its
//! `isRemoteAllowed` with this app's `image.remotePatterns` (`https://i.ytimg.com`), and the app's
//! allow-lists from `server/image-transform.ts` and `lib/image-widths.ts`.
//!
//! The query is read the way `URLSearchParams` reads it (`application/x-www-form-urlencoded`, names
//! and values decoded, the first value of a repeated name wins), and numbers the way `parseInt` reads
//! them, so the engine accepts exactly the URLs the app does and computes the same cache key.

use url::Url;

/// `THUMBNAIL_WIDTHS` (16:9).
pub const THUMBNAIL_WIDTHS: [u32; 5] = [320, 480, 640, 960, 1280];
/// `SHORT_THUMBNAIL_WIDTHS` (9:16).
pub const SHORT_THUMBNAIL_WIDTHS: [u32; 4] = [240, 360, 480, 720];
/// `FALLBACK_THUMBNAIL_WIDTHS` (4:3).
pub const FALLBACK_THUMBNAIL_WIDTHS: [u32; 2] = [320, 480];
/// `PLAYLIST_THUMBNAIL_WIDTHS` (16:9).
pub const PLAYLIST_THUMBNAIL_WIDTHS: [u32; 3] = [320, 480, 640];

/// `Math.round(width / ratio)` where `ratio` is `numerator / denominator`.
fn height_for(width: u32, numerator: u32, denominator: u32) -> u32 {
	let ratio = f64::from(numerator) / f64::from(denominator);
	let height = (f64::from(width) / ratio + 0.5).floor();

	#[expect(
		clippy::cast_possible_truncation,
		clippy::cast_sign_loss,
		reason = "a thumbnail height is a small positive integer"
	)]
	let height = height as u32;
	height
}

/// Whether `width` alone is a remote width the app renders (`REMOTE_WIDTHS`).
#[must_use]
pub fn is_remote_width(width: u32) -> bool {
	THUMBNAIL_WIDTHS
		.iter()
		.chain(&PLAYLIST_THUMBNAIL_WIDTHS)
		.chain(&SHORT_THUMBNAIL_WIDTHS)
		.chain(&FALLBACK_THUMBNAIL_WIDTHS)
		.any(|known| *known == width)
}

/// Whether `width`×`height` is a remote size the app renders (`REMOTE_SIZES`).
#[must_use]
pub fn is_remote_size(width: u32, height: u32) -> bool {
	let sized = |widths: &[u32], numerator, denominator| {
		widths
			.iter()
			.any(|known| *known == width && height_for(*known, numerator, denominator) == height)
	};

	sized(&THUMBNAIL_WIDTHS, 16, 9)
		|| sized(&PLAYLIST_THUMBNAIL_WIDTHS, 16, 9)
		|| sized(&SHORT_THUMBNAIL_WIDTHS, 9, 16)
		|| sized(&FALLBACK_THUMBNAIL_WIDTHS, 4, 3)
}

/// `Number.parseInt(value)` with no radix, as an integer, or `None` for `NaN`. Values far outside a
/// thumbnail's range saturate; they are refused all the same.
#[must_use]
pub fn parse_int(value: &str) -> Option<i64> {
	let trimmed = value.trim_start_matches(crate::js::is_js_whitespace);
	let (negative, unsigned) = match trimmed.as_bytes().first() {
		Some(b'-') => (true, &trimmed[1..]),
		Some(b'+') => (false, &trimmed[1..]),
		_ => (false, trimmed),
	};
	let (radix, digits) = match unsigned.get(..2) {
		Some("0x" | "0X") => (16, &unsigned[2..]),
		_ => (10, unsigned),
	};

	let mut seen = false;
	let mut number: i64 = 0;

	for character in digits.chars() {
		let Some(digit) = character.to_digit(radix) else {
			break;
		};

		seen = true;
		number = number
			.saturating_mul(i64::from(radix))
			.saturating_add(i64::from(digit));
	}

	seen.then_some(if negative { -number } else { number })
}

/// The query of a `/_image` request, as `parseURL` and `hasOnlyRenderedParams` read it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImageQuery {
	pub href: Option<String>,
	pub width: Option<String>,
	pub height: Option<String>,
	pub format: Option<String>,
	/// Whether the query names only `href`, `w`, `h` and `f` (`hasOnlyRenderedParams`): anything else
	/// (`q`, `fit`, `position`, `background`) would let a caller steer the encoder.
	pub only_rendered: bool,
}

impl ImageQuery {
	/// Reads a raw query string (without `?`).
	#[must_use]
	pub fn parse(query: &str) -> Self {
		let mut parsed = Self {
			only_rendered: true,
			..Self::default()
		};

		for (name, value) in form_urlencoded::parse(query.as_bytes()) {
			let slot = match name.as_ref() {
				"href" => &mut parsed.href,
				"w" => &mut parsed.width,
				"h" => &mut parsed.height,
				"f" => &mut parsed.format,
				_ => {
					parsed.only_rendered = false;
					continue;
				}
			};

			if slot.is_none() {
				*slot = Some(value.into_owned());
			}
		}

		parsed
	}
}

/// A remote transform the app renders.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTransform {
	/// The source URL, parsed.
	pub src: Url,
	pub width: u32,
	pub height: Option<u32>,
	/// `transformKey`: what makes two requests produce the same bytes.
	pub key: String,
}

/// What `/_image` does with a query.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
	/// No `href` (or an empty one): `parseURL` gives nothing usable, and the endpoint answers 500.
	ServerError,
	/// A remote source outside `remotePatterns`: 403 `Forbidden`.
	Forbidden,
	/// A transform the app doesn't render: 400 `Unsupported image size`.
	Unsupported,
	/// A local source (the channel banner, an `/img/usr` path): Astro's own endpoint serves it.
	Local,
	Remote(RemoteTransform),
}

/// `isRemoteAllowed(src, imageConfig)` with `remotePatterns: [{ protocol: 'https', hostname:
/// 'i.ytimg.com' }]` and no `domains`: any port and path.
#[must_use]
pub fn is_remote_allowed(url: &Url) -> bool {
	url.scheme() == "https" && url.host_str() == Some("i.ytimg.com")
}

/// The decision for a parsed query, in the endpoint's order: 500, 403, 400, then local or remote.
#[must_use]
pub fn decide(query: &ImageQuery) -> Decision {
	let Some(src) = query.href.as_deref().filter(|src| !src.is_empty()) else {
		return Decision::ServerError;
	};

	let remote = Url::parse(src).ok();

	if let Some(url) = &remote
		&& !is_remote_allowed(url)
	{
		return Decision::Forbidden;
	}

	let Some(url) = remote else {
		return Decision::Local;
	};

	if !query.only_rendered || query.format.as_deref() != Some("webp") {
		return Decision::Unsupported;
	}

	let Some(width) = query.width.as_deref().and_then(parse_int) else {
		return Decision::Unsupported;
	};

	let height = match query.height.as_deref() {
		None => None,
		Some(height) => match parse_int(height) {
			Some(height) => Some(height),
			None => return Decision::Unsupported,
		},
	};

	let (Ok(width), Ok(height)) = (u32::try_from(width), height.map(u32::try_from).transpose())
	else {
		return Decision::Unsupported;
	};

	let allowed = match height {
		None => is_remote_width(width),
		Some(height) => is_remote_size(width, height),
	};

	if !allowed {
		return Decision::Unsupported;
	}

	let key = format!(
		"{src}|{width}|{}|webp|",
		height.map_or_else(String::new, |height| height.to_string())
	);

	Decision::Remote(RemoteTransform {
		src: url,
		width,
		height,
		key,
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn decision(query: &str) -> Decision {
		decide(&ImageQuery::parse(query))
	}

	const HREF: &str = "https%3A%2F%2Fi.ytimg.com%2Fvi%2FdQw4w9WgXcQ%2Fmaxresdefault.jpg";

	#[test]
	fn the_app_rendered_sizes_are_allowed() {
		for (width, height) in [
			(320, 180),
			(480, 270),
			(640, 360),
			(960, 540),
			(1280, 720),
			(240, 427),
			(360, 640),
			(480, 853),
			(720, 1280),
			(320, 240),
			(480, 360),
		] {
			assert!(is_remote_size(width, height), "{width}x{height}");
		}

		assert!(!is_remote_size(480, 271));
		assert!(!is_remote_size(2560, 427));
		assert!(is_remote_width(240));
		assert!(!is_remote_width(250));
	}

	#[test]
	fn parse_int_reads_like_javascript() {
		assert_eq!(parse_int("480"), Some(480));
		assert_eq!(parse_int(" 480px"), Some(480));
		assert_eq!(parse_int("+480"), Some(480));
		assert_eq!(parse_int("-480"), Some(-480));
		assert_eq!(parse_int("0x1e0"), Some(480));
		assert_eq!(parse_int("480.9"), Some(480));
		assert_eq!(parse_int("4e2"), Some(4));
		assert_eq!(parse_int(""), None);
		assert_eq!(parse_int("px"), None);
		assert_eq!(parse_int("0x"), None);
		assert_eq!(parse_int("\u{FEFF}7"), Some(7));
	}

	#[test]
	fn a_rendered_transform_gets_the_app_cache_key() {
		let Decision::Remote(transform) = decision(&format!("href={HREF}&w=480&h=270&f=webp"))
		else {
			panic!("expected a remote transform");
		};

		assert_eq!(
			transform.key,
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg|480|270|webp|"
		);
		assert_eq!((transform.width, transform.height), (480, Some(270)));

		let Decision::Remote(width_only) = decision(&format!("href={HREF}&w=0x1e0&f=webp")) else {
			panic!("expected a remote transform");
		};
		assert_eq!(
			width_only.key,
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg|480||webp|"
		);
	}

	#[test]
	fn the_endpoint_order_of_refusals() {
		assert_eq!(decision("w=480&h=270&f=webp"), Decision::ServerError);
		assert_eq!(decision("href=&w=480"), Decision::ServerError);
		assert_eq!(
			decision("href=https%3A%2F%2Fexample.com%2Fa.jpg&w=1&q=9"),
			Decision::Forbidden
		);
		assert_eq!(
			decision("href=http%3A%2F%2Fi.ytimg.com%2Fa.jpg&w=480&h=270&f=webp"),
			Decision::Forbidden
		);
		assert_eq!(
			decision(&format!("href={HREF}&w=480&h=270&f=webp&q=90")),
			Decision::Unsupported
		);
		assert_eq!(
			decision(&format!("href={HREF}&w=480&h=270&f=avif")),
			Decision::Unsupported
		);
		assert_eq!(
			decision(&format!("href={HREF}&w=481&h=270&f=webp")),
			Decision::Unsupported
		);
		assert_eq!(
			decision(&format!("href={HREF}&w=480&h=abc&f=webp")),
			Decision::Unsupported
		);
		assert_eq!(
			decision(&format!("href={HREF}&h=270&f=webp")),
			Decision::Unsupported
		);
		assert_eq!(
			decision("href=%2Fimg%2Fusr%2Fbanner&w=2560&h=427&f=webp"),
			Decision::Local
		);
		// Local sources are judged by Astro's own endpoint, size included.
		assert_eq!(decision("href=%2Fimg%2Fusr%2Fbanner&w=1"), Decision::Local);
	}

	#[test]
	fn repeated_names_keep_the_first_value_and_encoded_names_count() {
		let Decision::Remote(transform) = decision(&format!("href={HREF}&w=480&w=9&h=270&f=webp"))
		else {
			panic!("expected a remote transform");
		};
		assert_eq!(transform.width, 480);

		assert!(matches!(
			decision(&format!("%68ref={HREF}&w=480&h=270&f=webp")),
			Decision::Remote(_)
		));
	}

	#[test]
	fn any_port_and_case_of_the_allowed_host_pass() {
		assert!(matches!(
			decision("href=https%3A%2F%2FI.YTIMG.COM%3A8443%2Fvi%2Fx%2Fa.jpg&w=480&h=270&f=webp"),
			Decision::Remote(_)
		));
	}
}
