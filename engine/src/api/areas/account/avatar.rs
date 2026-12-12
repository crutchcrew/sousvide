//! `/api/account/avatar`: `pages/api/account/avatar.ts` with `server/avatar.ts`.
//!
//! An upload is sniffed from its bytes, decoded (at most 40 megapixels, EXIF orientation applied,
//! the first frame of an animation), and re-encoded into two square WebP images at quality 82: 256 px
//! and 64 px, the small one made from the large one. sharp (libvips) and this pipeline (the
//! `image` decoders, `fast_image_resize`'s Lanczos3 and libwebp, [`crate::images::pipeline`]) make
//! the same sizes but not the same bytes, so the etag (the large image's SHA-256) differs from
//! what Bun would store for the same upload; both are valid for their own bytes. AVIF, which this
//! build doesn't decode, goes to Bun, and so does a Gravatar import.

use http::StatusCode;
use image::{DynamicImage, ImageDecoder as _, ImageFormat, ImageReader};
use rusqlite::params;
use serde::Serialize;

use crate::api::invalidate::Invalidation;
use crate::api::params::query_enum;
use crate::api::{Call, HttpError, Reply};

use super::session::sha256_hex;
use super::{error, signed_in_user};

/// `BODY_LIMITS.avatar`: 2 MiB.
const MAX_BYTES: usize = 2 * 1024 * 1024;

/// `MAX_INPUT_PIXELS`.
const MAX_INPUT_PIXELS: u64 = 40_000_000;

/// `WEBP_QUALITY`.
const QUALITY: f32 = 82.0;

/// `AVATAR_PIXELS`.
const LARGE: u32 = 256;
const SMALL: u32 = 64;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AvatarUrl<'a> {
	avatar_url: Option<&'a str>,
}

/// `GET /api/account/avatar`: `{ avatarUrl }`.
pub async fn get_avatar(call: Call) -> Result<Reply, HttpError> {
	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	Reply::json(&AvatarUrl {
		avatar_url: user.avatar_url.as_deref(),
	})
}

/// `DELETE /api/account/avatar` (`removeAvatar`).
pub async fn delete_avatar(call: Call) -> Result<Reply, HttpError> {
	let id = call.user()?.id.clone();
	let user_id = id.clone();
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);

	call.transaction(move |tx| {
		tx.execute(
			"DELETE FROM user_avatars WHERE userId = ?",
			params![user_id],
		)?;
		tx.execute(
			"UPDATE users SET avatarUrl = NULL, updatedAt = ? WHERE id = ?",
			params![at, user_id],
		)?;
		Ok(())
	})
	.await?;

	Ok(Reply::no_content().invalidate(Invalidation::User { user_id: id }))
}

/// The formats `detectImageFormat` accepts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sniffed {
	Jpeg,
	Png,
	Gif,
	Webp,
	Avif,
}

/// `detectImageFormat(bytes)`: the container from the first bytes.
fn sniff(bytes: &[u8]) -> Option<Sniffed> {
	let at = |offset: usize, text: &[u8]| bytes.get(offset..offset + text.len()) == Some(text);

	if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
		return Some(Sniffed::Jpeg);
	}

	if bytes.first() == Some(&0x89) && at(1, b"PNG\r\n\x1a\n") {
		return Some(Sniffed::Png);
	}

	if at(0, b"GIF87a") || at(0, b"GIF89a") {
		return Some(Sniffed::Gif);
	}

	if at(0, b"RIFF") && at(8, b"WEBP") {
		return Some(Sniffed::Webp);
	}

	if at(4, b"ftyp") && bytes.len() >= 16 {
		let size = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
		let size = usize::try_from(size).unwrap_or(usize::MAX);

		if size < 16 || size > bytes.len() || size % 4 != 0 {
			return None;
		}

		if at(8, b"avif") || at(8, b"avis") {
			return Some(Sniffed::Avif);
		}

		if (16..size).step_by(4).any(|offset| at(offset, b"avif")) {
			return Some(Sniffed::Avif);
		}
	}

	None
}

/// Why an upload was refused (`processAvatar`'s errors).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Refusal {
	Unsupported,
	TooLarge,
	Invalid,
	/// AVIF: Bun decodes it.
	Forward,
}

/// The two WebP images of an upload (`processAvatar`).
fn process(bytes: &[u8]) -> Result<(Vec<u8>, Vec<u8>), Refusal> {
	let format = match sniff(bytes).ok_or(Refusal::Unsupported)? {
		Sniffed::Jpeg => ImageFormat::Jpeg,
		Sniffed::Png => ImageFormat::Png,
		Sniffed::Gif => ImageFormat::Gif,
		Sniffed::Webp => ImageFormat::WebP,
		Sniffed::Avif => return Err(Refusal::Forward),
	};

	let mut decoder = ImageReader::with_format(std::io::Cursor::new(bytes), format)
		.into_decoder()
		.map_err(|_| Refusal::Invalid)?;
	let (width, height) = decoder.dimensions();

	// sharp reads the header and refuses before it decodes a pixel
	if u64::from(width) * u64::from(height) > MAX_INPUT_PIXELS {
		return Err(Refusal::TooLarge);
	}

	let orientation = decoder.orientation().ok();
	let mut image = DynamicImage::from_decoder(decoder).map_err(|_| Refusal::Invalid)?;

	if let Some(orientation) = orientation {
		image.apply_orientation(orientation);
	}

	let large =
		crate::images::pipeline::square_webp(&image, LARGE, QUALITY).ok_or(Refusal::Invalid)?;
	// The small size comes from the large one, as encoded
	let reread = image::load_from_memory_with_format(&large, ImageFormat::WebP)
		.map_err(|_| Refusal::Invalid)?;
	let small =
		crate::images::pipeline::square_webp(&reread, SMALL, QUALITY).ok_or(Refusal::Invalid)?;

	Ok((large.to_vec(), small.to_vec()))
}

/// `PUT /api/account/avatar`: an uploaded image (`setAvatar`). A JSON body (a Gravatar import)
/// and `?source=gravatar` go to Bun.
pub async fn put_avatar(mut call: Call) -> Result<Reply, HttpError> {
	let content_type = crate::js::header(call.headers(), "content-type").unwrap_or_default();

	if content_type.starts_with("application/json") {
		return Ok(call.forward());
	}

	let source = query_enum(call.query(), "source", &["upload", "gravatar"], "upload")?;

	if source == "gravatar" {
		return Ok(call.forward());
	}

	let bytes = call.body_bytes(MAX_BYTES).await?;
	let processed = tokio::task::spawn_blocking(move || process(&bytes))
		.await
		.map_err(HttpError::internal)?;

	let (large, small) = match processed {
		Ok(images) => images,
		Err(Refusal::Forward) => return Ok(call.forward()),
		Err(Refusal::Unsupported) => {
			return Err(error(
				StatusCode::BAD_REQUEST,
				"UNSUPPORTED_IMAGE",
				"Use a JPEG, PNG, WebP, GIF or AVIF image",
			));
		}
		Err(Refusal::TooLarge) => {
			return Err(error(
				StatusCode::BAD_REQUEST,
				"IMAGE_TOO_LARGE",
				"Use an image of at most 40 megapixels",
			));
		}
		Err(Refusal::Invalid) => {
			return Err(error(
				StatusCode::BAD_REQUEST,
				"INVALID_IMAGE",
				"This file could not be read as an image",
			));
		}
	};

	let id = call.user()?.id.clone();
	let mut etag = sha256_hex(&large);
	etag.truncate(16);
	let avatar_url = format!("/avatars/{id}/{etag}.webp");
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let (user_id, url) = (id.clone(), avatar_url.clone());

	call.transaction(move |tx| {
		tx.execute(
			"INSERT INTO user_avatars (userId, source, etag, large, small, updatedAt) VALUES (?, 'upload', ?, ?, ?, ?) ON CONFLICT (userId) DO UPDATE SET source = 'upload', etag = excluded.etag, large = excluded.large, small = excluded.small, updatedAt = excluded.updatedAt",
			params![user_id, etag, large, small, at],
		)?;
		tx.execute(
			"UPDATE users SET avatarUrl = ?, updatedAt = ? WHERE id = ?",
			params![url, at, user_id],
		)?;
		Ok(())
	})
	.await?;

	Ok(Reply::json(&AvatarUrl {
		avatar_url: Some(&avatar_url),
	})?
	.invalidate(Invalidation::User { user_id: id }))
}

#[cfg(test)]
mod tests {
	use super::*;

	fn png(width: u32, height: u32, alpha: bool) -> Vec<u8> {
		let mut out = Vec::new();
		let image = if alpha {
			DynamicImage::new_rgba8(width, height)
		} else {
			DynamicImage::new_rgb8(width, height)
		};
		image
			.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::Png)
			.unwrap_or_else(|e| panic!("{e}"));
		out
	}

	fn size(webp: &[u8]) -> (u32, u32) {
		let image = image::load_from_memory(webp).unwrap_or_else(|e| panic!("{e}"));
		(image.width(), image.height())
	}

	#[test]
	fn makes_two_squares_enlarging_small_images() {
		let (large, small) = process(&png(40, 90, true)).unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!((size(&large), size(&small)), ((256, 256), (64, 64)));
		assert!(large.starts_with(b"RIFF"));

		let (large, _) = process(&png(1200, 300, false)).unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(size(&large), (256, 256));
	}

	#[test]
	fn refuses_what_sharp_refuses() {
		assert_eq!(process(b"<svg></svg>"), Err(Refusal::Unsupported));
		assert_eq!(
			process(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0, 0]),
			Err(Refusal::Invalid)
		);
		let mut avif = vec![0, 0, 0, 16];
		avif.extend_from_slice(b"ftypavif\0\0\0\0");
		assert_eq!(process(&avif), Err(Refusal::Forward));
	}
}
