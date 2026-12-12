//! The image transform, matching what Astro's sharp service (`astro/assets/services/sharp`) does
//! for the transforms this app renders: `f=webp`, a width, maybe a height, no `q`, `fit` or
//! `background`.
//!
//! sharp, as Astro drives it:
//!
//! - detects the input format from its bytes (Astro's vendored `image-size` detector), refuses an
//!   unknown one and an SVG (`dangerouslyProcessSVG` is off), both as errors (the endpoint's 500);
//! - applies the EXIF orientation;
//! - resizes with Lanczos3, never enlarging: with a height, `fit: cover` (the default, since the
//!   app sends no `fit`) scales by the smaller of the two shrink factors and then crops the centre,
//!   offset `(in - out + 1) / 2` as sharp's `CalculateCrop` does; with only a width, keeps the
//!   aspect ratio;
//! - encodes lossy WebP with sharp's defaults: quality 80, alpha quality 100, effort (method) 4;
//! - passes the input through unchanged, in its detected format, when it can't decode or encode it
//!   (a corrupt file, more than 268 402 689 pixels, a format sharp can't read).
//!
//! The decoders are pure Rust (`image`, with `zune-jpeg` for JPEG), the resize is
//! `fast_image_resize` (SIMD), and the encoder is libwebp itself, statically linked, which is also
//! what libvips calls. Output sizes land within a few percent of sharp's and the pixels within
//! 38–46 dB PSNR of them (`engine/README.md`). Known differences: sharp shrinks JPEGs while decoding
//! (DCT scaling) where this decodes in full; formats this build can't decode (HEIF/AVIF, TIFF, BMP)
//! pass through where sharp would convert them; an animated GIF or WebP keeps only its first frame;
//! embedded ICC profiles are ignored instead of converted to sRGB. None of these occur in
//! `i.ytimg.com` thumbnails, the only remote source the endpoint accepts.

use std::io::Cursor;

use bytes::Bytes;
use fast_image_resize as resize;
use image::{DynamicImage, ImageDecoder as _, ImageReader};

/// sharp's default `limitInputPixels`: 0x3FFF × 0x3FFF.
pub const MAX_INPUT_PIXELS: u64 = 0x3FFF * 0x3FFF;

/// sharp's default WebP quality.
pub const WEBP_QUALITY: f32 = 80.0;

/// sharp's default WebP effort, libwebp's `method`.
pub const WEBP_EFFORT: i32 = 4;

/// What a transform produced: the bytes and the format they are in (`webp`, or the source's
/// detected format when it passed through).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Produced {
	pub bytes: Bytes,
	pub format: &'static str,
}

/// Why a source can't be transformed at all (the endpoint answers 500).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransformError {
	/// The detector doesn't recognise the bytes (`NoImageMetadata`).
	UnknownFormat,
	/// An SVG, which the app doesn't rasterise (`UnsupportedImageFormat`).
	Svg,
}

impl std::fmt::Display for TransformError {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.write_str(match self {
			Self::UnknownFormat => "the source is not an image",
			Self::Svg => "SVG image processing is disabled",
		})
	}
}

impl std::error::Error for TransformError {}

fn is_js_whitespace_byte(byte: u8) -> bool {
	matches!(byte, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ')
}

/// `svgReg` (`/<svg\s([^>"']|"[^"]*"|'[^']*')*>/`) over the first 1000 bytes.
fn looks_like_svg(input: &[u8]) -> bool {
	let head = &input[..input.len().min(1000)];
	let mut start = 0;

	while let Some(found) = head[start..]
		.windows(4)
		.position(|window| window == b"<svg")
	{
		let mut at = start + found + 4;
		start = start + found + 1;

		if !head.get(at).copied().is_some_and(is_js_whitespace_byte) {
			continue;
		}

		at += 1;

		while let Some(&byte) = head.get(at) {
			match byte {
				b'>' => return true,
				b'"' | b'\'' => match head[at + 1..].iter().position(|next| *next == byte) {
					Some(close) => at += close + 2,
					None => break,
				},
				_ => at += 1,
			}
		}
	}

	false
}

/// The HEIF family brands `image-size` recognises in an `ftyp` box.
const HEIF_BRANDS: [&[u8; 4]; 8] = [
	b"avif", b"avis", b"mif1", b"msf1", b"heic", b"heix", b"hevc", b"hevx",
];

/// Astro's `detector`, for the formats a remote image can plausibly be: the type name it reports,
/// which is also the format a pass-through is served and cached as (`image/jpg` for a JPEG).
#[must_use]
pub fn detect_format(input: &[u8]) -> Option<&'static str> {
	let at = |start: usize, text: &[u8]| input.get(start..start + text.len()) == Some(text);

	if at(0, &[0xff, 0xd8]) {
		return Some("jpg");
	}

	if at(1, b"PNG\r\n\x1a\n") && (at(12, b"IHDR") || (at(12, b"CgBI") && at(28, b"IHDR"))) {
		return Some("png");
	}

	if at(0, b"GIF87a") || at(0, b"GIF89a") {
		return Some("gif");
	}

	if at(0, b"RIFF") && at(8, b"WEBP") && at(12, b"VP8") {
		return Some("webp");
	}

	if at(4, b"ftyp")
		&& input
			.get(8..12)
			.is_some_and(|brand| HEIF_BRANDS.iter().any(|known| known.as_slice() == brand))
	{
		return Some("heif");
	}

	if at(0, b"BM") {
		return Some("bmp");
	}

	if at(0, b"II*\0") || at(0, b"MM\0*") {
		return Some("tiff");
	}

	looks_like_svg(input).then_some("svg")
}

/// The size sharp resizes to before cropping, and the crop: `(resized, crop)`.
#[must_use]
pub fn plan(source: (u32, u32), width: u32, height: Option<u32>) -> ((u32, u32), (u32, u32)) {
	let (source_width, source_height) = (f64::from(source.0), f64::from(source.1));

	let shrink = match height {
		// `fit: cover`: the axis that shrinks least decides.
		Some(height) => (source_width / f64::from(width)).min(source_height / f64::from(height)),
		None => source_width / f64::from(width),
	}
	// `withoutEnlargement`.
	.max(1.0);

	#[expect(
		clippy::cast_possible_truncation,
		clippy::cast_sign_loss,
		reason = "the scaled size is positive and at most the source size"
	)]
	let scaled = |length: f64| ((length / shrink).round() as u32).max(1);

	let resized = (scaled(source_width), scaled(source_height));
	let crop = match height {
		Some(height) => (width.min(resized.0), height.min(resized.1)),
		None => resized,
	};

	(resized, crop)
}

/// Decodes, applying the EXIF orientation. `None` when sharp would have failed to decode.
fn decode(input: &[u8]) -> Option<DynamicImage> {
	let reader = ImageReader::new(Cursor::new(input))
		.with_guessed_format()
		.ok()?;
	let mut decoder = reader.into_decoder().ok()?;
	let (width, height) = decoder.dimensions();

	if u64::from(width) * u64::from(height) > MAX_INPUT_PIXELS {
		return None;
	}

	let orientation = decoder.orientation().ok();
	let mut image = DynamicImage::from_decoder(decoder).ok()?;

	if let Some(orientation) = orientation {
		image.apply_orientation(orientation);
	}

	Some(image)
}

/// Resizes and crops packed pixels with `channels` bytes each.
fn resize_and_crop(
	pixels: Vec<u8>,
	source: (u32, u32),
	channels: u32,
	resized: (u32, u32),
	crop: (u32, u32),
) -> Option<Vec<u8>> {
	let pixel_type = if channels == 4 {
		resize::PixelType::U8x4
	} else {
		resize::PixelType::U8x3
	};

	let scaled = if resized == source {
		pixels
	} else {
		let from =
			resize::images::Image::from_vec_u8(source.0, source.1, pixels, pixel_type).ok()?;
		let mut to = resize::images::Image::new(resized.0, resized.1, pixel_type);
		// Alpha is premultiplied around the convolution by default, as libvips does.
		let options = resize::ResizeOptions::new()
			.resize_alg(resize::ResizeAlg::Convolution(resize::FilterType::Lanczos3));
		resize::Resizer::new()
			.resize(&from, &mut to, &options)
			.ok()?;
		to.into_vec()
	};

	if crop == resized {
		return Some(scaled);
	}

	// sharp's `CalculateCrop` for the centre: `(in - out + 1) / 2`.
	let left = (resized.0 - crop.0).div_ceil(2);
	let top = (resized.1 - crop.1).div_ceil(2);
	let row = usize::try_from(resized.0 * channels).ok()?;
	let start = usize::try_from(left * channels).ok()?;
	let length = usize::try_from(crop.0 * channels).ok()?;
	let mut cropped = Vec::with_capacity(length * usize::try_from(crop.1).ok()?);

	for y in top..top + crop.1 {
		let offset = usize::try_from(y).ok()? * row + start;
		cropped.extend_from_slice(scaled.get(offset..offset + length)?);
	}

	Some(cropped)
}

/// Encodes packed RGB or RGBA as lossy WebP with sharp's defaults.
fn encode_webp(pixels: &[u8], size: (u32, u32), channels: u32) -> Option<Bytes> {
	encode_webp_at(pixels, size, channels, WEBP_QUALITY)
}

/// Encodes packed RGB or RGBA as lossy WebP with sharp's defaults but the quality.
fn encode_webp_at(pixels: &[u8], size: (u32, u32), channels: u32, quality: f32) -> Option<Bytes> {
	let encoder = if channels == 4 {
		webp::Encoder::from_rgba(pixels, size.0, size.1)
	} else {
		webp::Encoder::from_rgb(pixels, size.0, size.1)
	};
	let mut config = webp::WebPConfig::new().ok()?;
	config.quality = quality;
	config.method = WEBP_EFFORT;
	config.alpha_quality = 100;
	let memory = encoder.encode_advanced(&config).ok()?;

	Some(Bytes::copy_from_slice(&memory))
}

/// `sharp(image).resize(side, side, { fit: 'cover' }).webp({ quality })`, as the avatars take it
/// (`server/avatar.ts`): scaled so the shorter side is `side`, enlarging a smaller image, then
/// cropped to the centre square. `None` when the resize or the encoder fails.
pub(crate) fn square_webp(image: &DynamicImage, side: u32, quality: f32) -> Option<Bytes> {
	let source = (image.width(), image.height());
	let shrink = (f64::from(source.0) / f64::from(side)).min(f64::from(source.1) / f64::from(side));

	#[expect(
		clippy::cast_possible_truncation,
		clippy::cast_sign_loss,
		reason = "the scaled size is positive and bounded by the input's pixel limit"
	)]
	let scaled = |length: u32| ((f64::from(length) / shrink).round() as u32).max(side);

	let resized = (scaled(source.0), scaled(source.1));
	let (pixels, channels) = if image.color().has_alpha() {
		(image.to_rgba8().into_raw(), 4)
	} else {
		(image.to_rgb8().into_raw(), 3)
	};
	let pixels = resize_and_crop(pixels, source, channels, resized, (side, side))?;

	encode_webp_at(&pixels, (side, side), channels, quality)
}

/// Decodes, resizes and encodes; `None` when sharp would have thrown from `toBuffer`.
fn convert(input: &[u8], width: u32, height: Option<u32>) -> Option<Bytes> {
	let image = decode(input)?;
	let source = (image.width(), image.height());
	let (resized, crop) = plan(source, width, height);
	let (pixels, channels) = if image.color().has_alpha() {
		(image.into_rgba8().into_raw(), 4)
	} else {
		(image.into_rgb8().into_raw(), 3)
	};
	let pixels = resize_and_crop(pixels, source, channels, resized, crop)?;

	encode_webp(&pixels, crop, channels)
}

/// The `f=webp` transform of `input` to `width` (and `height`). CPU-bound: run it off the async
/// threads.
///
/// # Errors
///
/// An input that isn't a recognisable image, or an SVG.
pub fn transform(
	input: &Bytes,
	width: u32,
	height: Option<u32>,
) -> Result<Produced, TransformError> {
	let detected = detect_format(input).ok_or(TransformError::UnknownFormat)?;

	if detected == "svg" {
		return Err(TransformError::Svg);
	}

	Ok(match convert(input, width, height) {
		Some(bytes) => Produced {
			bytes,
			format: "webp",
		},
		// sharp can't read it: Astro serves the source unmodified.
		None => Produced {
			bytes: input.clone(),
			format: detected,
		},
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn jpeg(width: u32, height: u32) -> Bytes {
		let mut pixels = Vec::with_capacity((width * height * 3) as usize);

		for y in 0..height {
			for x in 0..width {
				#[expect(clippy::cast_possible_truncation, reason = "a test gradient")]
				pixels.extend_from_slice(&[(x % 256) as u8, (y % 256) as u8, 128]);
			}
		}

		let mut out = Vec::new();
		image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85)
			.encode(&pixels, width, height, image::ExtendedColorType::Rgb8)
			.unwrap_or_else(|e| panic!("{e}"));
		Bytes::from(out)
	}

	fn webp_size(bytes: &[u8]) -> (u32, u32) {
		let image = image::load_from_memory(bytes).unwrap_or_else(|e| panic!("{e}"));
		(image.width(), image.height())
	}

	#[test]
	fn detects_formats_like_astro() {
		assert_eq!(detect_format(&jpeg(4, 4)), Some("jpg"));
		assert_eq!(
			detect_format(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0"),
			Some("png")
		);
		assert_eq!(detect_format(b"GIF89a...."), Some("gif"));
		assert_eq!(detect_format(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
		assert_eq!(detect_format(b"\0\0\0\x1cftypavif"), Some("heif"));
		assert_eq!(detect_format(b"<svg xmlns=\"x\">"), Some("svg"));
		assert_eq!(
			detect_format(b"<?xml version='1.0'?>\n<svg\nwidth='1' a=\">\">"),
			Some("svg")
		);
		assert_eq!(detect_format(b"<svgx>"), None);
		assert_eq!(detect_format(b"<html><body>"), None);
		assert_eq!(detect_format(b""), None);
	}

	#[test]
	fn plans_like_sharp() {
		// cover, both axes shrink equally
		assert_eq!(plan((1280, 720), 480, Some(270)), ((480, 270), (480, 270)));
		// cover, 16:9 source into 4:3: resize by height, crop the width
		assert_eq!(plan((1280, 720), 320, Some(240)), ((427, 240), (320, 240)));
		// never enlarged: a small source keeps its size and is cropped to what fits
		assert_eq!(plan((480, 360), 640, Some(360)), ((480, 360), (480, 360)));
		assert_eq!(plan((480, 360), 1280, Some(720)), ((480, 360), (480, 360)));
		// width only keeps the aspect ratio
		assert_eq!(plan((1280, 720), 480, None), ((480, 270), (480, 270)));
		assert_eq!(plan((320, 180), 480, None), ((320, 180), (320, 180)));
	}

	#[test]
	fn transforms_to_webp_at_the_planned_size() {
		let produced =
			transform(&jpeg(1280, 720), 480, Some(270)).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(produced.format, "webp");
		assert_eq!(&produced.bytes[..4], b"RIFF");
		assert_eq!(webp_size(&produced.bytes), (480, 270));

		let cropped = transform(&jpeg(1280, 720), 320, Some(240)).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(webp_size(&cropped.bytes), (320, 240));

		let small = transform(&jpeg(480, 360), 640, Some(360)).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(webp_size(&small.bytes), (480, 360));
	}

	#[test]
	fn an_undecodable_image_passes_through_in_its_format() {
		let mut corrupt = jpeg(64, 64).to_vec();
		corrupt.truncate(20);
		let corrupt = Bytes::from(corrupt);

		assert_eq!(
			transform(&corrupt, 480, Some(270)),
			Ok(Produced {
				bytes: corrupt.clone(),
				format: "jpg"
			})
		);
	}

	#[test]
	fn unknown_and_svg_sources_are_errors() {
		assert_eq!(
			transform(&Bytes::from_static(b"<html>"), 480, None),
			Err(TransformError::UnknownFormat)
		);
		assert_eq!(
			transform(&Bytes::from_static(b"<svg width='1'></svg>"), 480, None),
			Err(TransformError::Svg)
		);
	}
}
