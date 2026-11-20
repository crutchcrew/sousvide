import { deflateSync, hash } from 'bun'
import { describe, expect, it, spyOn } from 'bun:test'

import sharp from 'sharp'

import { detectImageFormat, processAvatar } from './avatar'
import { HttpError } from './http'

/** A 300×200 solid image in `format`, so centre-cropping has something to cut. */
async function image(format: 'jpeg' | 'png' | 'webp' | 'gif' | 'avif'): Promise<Uint8Array> {
	const bytes = await sharp({
		create: { width: 300, height: 200, channels: 3, background: '#2a9d8f' },
	})
		.toFormat(format)
		.toBuffer()

	return bytes
}

function ftyp(majorBrand: string, ...compatibleBrands: string[]): Uint8Array {
	const bytes = new Uint8Array(16 + compatibleBrands.length * 4)
	new DataView(bytes.buffer).setUint32(0, bytes.length)
	bytes.set(new TextEncoder().encode(`ftyp${majorBrand}`), 4)
	bytes.set(new TextEncoder().encode(compatibleBrands.join('')), 16)

	return bytes
}

const svg =
	'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>'

/** A JPEG carrying copyright and GPS EXIF tags, the data an avatar must not leak. */
async function jpegWithGps(): Promise<Uint8Array> {
	const bytes = await sharp({
		create: { width: 300, height: 200, channels: 3, background: '#e76f51' },
	})
		.jpeg()
		.withExif({
			IFD0: { Copyright: 'someone' },
			IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
		})
		.toBuffer()

	return bytes
}

/** A two-frame animated GIF: 8×16 raw pixels split into two 8×8 pages. */
async function animatedGif(): Promise<Uint8Array> {
	const raw = new Uint8Array(8 * 16 * 3)
	raw.fill(255, 0, 8 * 8 * 3)

	const bytes = await sharp(raw, { raw: { width: 8, height: 16, channels: 3, pageHeight: 8 } })
		.gif()
		.toBuffer()

	return bytes
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const body = new Uint8Array([...new TextEncoder().encode(type), ...data])
	const frame = new Uint8Array(8 + body.length)
	const view = new DataView(frame.buffer)
	view.setUint32(0, data.length)
	frame.set(body, 4)
	view.setUint32(4 + body.length, hash.crc32(body))

	return frame
}

/** A valid 63-byte PNG whose header claims 50 000 × 50 000 pixels: 10 GB of RGBA if decoded. */
function bombPng(): Uint8Array {
	const header = new Uint8Array(13)
	const view = new DataView(header.buffer)
	view.setUint32(0, 50_000)
	view.setUint32(4, 50_000)
	header[8] = 8
	header[9] = 2
	const pixels = deflateSync(new Uint8Array(100))

	return new Uint8Array([
		0x89,
		...new TextEncoder().encode('PNG\r\n\u001A\n'),
		...pngChunk('IHDR', header),
		...pngChunk('IDAT', pixels),
		...pngChunk('IEND', new Uint8Array(0)),
	])
}

async function rejection(bytes: Uint8Array): Promise<HttpError> {
	try {
		await processAvatar(bytes)
	} catch (error) {
		if (error instanceof HttpError) {
			return error
		}

		throw error
	}

	throw new Error('processAvatar accepted the image')
}

describe('avatar', () => {
	describe('detectImageFormat', () => {
		it('recognises the accepted raster formats from their magic bytes', async () => {
			expect(detectImageFormat(await image('jpeg'))).toBe('jpeg')
			expect(detectImageFormat(await image('png'))).toBe('png')
			expect(detectImageFormat(await image('webp'))).toBe('webp')
			expect(detectImageFormat(await image('gif'))).toBe('gif')
			expect(detectImageFormat(await image('avif'))).toBe('avif')
		})

		it('accepts AVIF major and compatible brands inside a complete ftyp box', () => {
			expect(detectImageFormat(ftyp('avif'))).toBe('avif')
			expect(detectImageFormat(ftyp('avis'))).toBe('avif')
			expect(detectImageFormat(ftyp('mif1', 'miaf', 'avif'))).toBe('avif')
		})

		it.each([0, 1, 12, 17, 24, 0xff_ff_ff_ff])('rejects an invalid ftyp box size %i', (size) => {
			const bytes = ftyp('avif')
			new DataView(bytes.buffer).setUint32(0, size)
			expect(detectImageFormat(bytes)).toBeNull()
		})

		it('ignores AVIF brands outside the box, in the minor version or off alignment', () => {
			const outside = new Uint8Array([...ftyp('mif1'), ...new TextEncoder().encode('avif')])
			const minorVersion = ftyp('mif1')
			minorVersion.set(new TextEncoder().encode('avif'), 12)

			expect(detectImageFormat(outside)).toBeNull()
			expect(detectImageFormat(minorVersion)).toBeNull()
			expect(detectImageFormat(ftyp('mif1', 'xavi', 'fxxx'))).toBeNull()
		})

		it.each([
			[0xff, 0xd8],
			[0x89, 0x50, 0x4e, 0x47],
			[...new TextEncoder().encode('GIF89')],
			[...new TextEncoder().encode('RIFFxxxxWEB')],
		])('rejects an incomplete raster signature %j', (signature) => {
			expect(detectImageFormat(new Uint8Array(signature))).toBeNull()
		})

		it('rejects everything else, whatever the file is called', () => {
			// A Windows executable, an SVG, a zip and an empty file.
			expect(detectImageFormat(new TextEncoder().encode('MZ\u0090\0\u0003\0\0\0'))).toBeNull()
			expect(
				detectImageFormat(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">')),
			).toBeNull()
			expect(detectImageFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]))).toBeNull()
			expect(detectImageFormat(new Uint8Array())).toBeNull()
		})
	})

	describe('processAvatar', () => {
		it.each(['jpeg', 'png', 'webp', 'gif', 'avif'] as const)(
			'centre-crops %s to 256 and 64 px square WebPs',
			async (format) => {
				const { large, small } = await processAvatar(await image(format))
				const largeMeta = await sharp(large).metadata()
				const smallMeta = await sharp(small).metadata()

				expect(largeMeta).toMatchObject({ format: 'webp', width: 256, height: 256 })
				expect(smallMeta).toMatchObject({ format: 'webp', width: 64, height: 64 })
			},
		)

		it.each([`<!--ftypavif-->${svg}`, svg, 'II\u002A\0', '%PDF-1.7'])(
			'rejects unsupported input %s',
			async (source) => {
				const bytes = new TextEncoder().encode(source)
				expect(detectImageFormat(bytes)).toBeNull()
				expect(await rejection(bytes)).toMatchObject({ status: 400, code: 'UNSUPPORTED_IMAGE' })
			},
		)

		it('blocks SVG and TIFF in the decoder even without sniffing', async () => {
			const tiff = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
				.tiff()
				.toBuffer()

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(sharp(new TextEncoder().encode(svg)).metadata()).rejects.toThrow(
				'unsupported image format',
			)
			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(sharp(tiff).metadata()).rejects.toThrow('unsupported image format')
		})

		it.each([
			['png', 'gif', undefined],
			['avif', 'heif', 'hevc'],
		] as const)(
			'rejects %s when the decoded format or compression disagrees',
			async (format, decoded, compression) => {
				const bytes = await image(format)
				const metadata = await sharp(bytes).metadata()

				const decoder = spyOn(sharp.prototype, 'metadata').mockResolvedValueOnce({
					...metadata,
					format: decoded,
					compression,
				})

				try {
					expect(await rejection(bytes)).toMatchObject({ status: 400, code: 'INVALID_IMAGE' })
				} finally {
					decoder.mockRestore()
				}
			},
		)

		it('strips EXIF, including GPS, from a JPEG', async () => {
			const input = await jpegWithGps()
			const inputMeta = await sharp(input).metadata()
			expect(inputMeta.exif).toBeDefined()

			const { large, small } = await processAvatar(input)
			const largeMeta = await sharp(large).metadata()
			const smallMeta = await sharp(small).metadata()

			expect(largeMeta.exif).toBeUndefined()
			expect(smallMeta.exif).toBeUndefined()
		})

		it('keeps only the first frame of an animated GIF', async () => {
			const input = await animatedGif()
			const inputMeta = await sharp(input, { animated: true }).metadata()
			expect(inputMeta.pages).toBe(2)

			const { large } = await processAvatar(input)
			const output = await sharp(large, { animated: true }).metadata()

			expect(output.format).toBe('webp')
			expect(output.pages ?? 1).toBe(1)
		})

		it('rejects a renamed executable with a clear message', async () => {
			const error = await rejection(new TextEncoder().encode('MZ\u0090\0\u0003\0\0\0 not an image'))

			expect(error).toMatchObject({ status: 400, code: 'UNSUPPORTED_IMAGE' })
		})

		it('rejects a decompression bomb from its header, without decoding it', async () => {
			// oxlint-disable-next-line eslint/no-undef -- Bun has no resident-memory reading of its own
			const before = process.memoryUsage().rss
			const error = await rejection(bombPng())

			expect(error).toMatchObject({ status: 400, code: 'IMAGE_TOO_LARGE' })
			// Decoding even a slice of 2.5 gigapixels would show up here.
			// oxlint-disable-next-line eslint/no-undef
			expect(process.memoryUsage().rss - before).toBeLessThan(100 * 1024 * 1024)
		})

		it('rejects a file with image magic bytes but corrupt contents', async () => {
			const bytes = await image('png')
			bytes.fill(0, 40)

			expect(await rejection(bytes)).toMatchObject({ status: 400, code: 'INVALID_IMAGE' })
		})
	})
})
