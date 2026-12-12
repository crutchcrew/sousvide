/*
 * Image fixtures for the mock upstream, generated on first use and cached under bench/.cache (not
 * committed). They are synthetic photos (gradients, a shape and grain), so they compress like real
 * thumbnails rather than like flat colour: hqdefault ~21 KiB, maxresdefault ~98 KiB as JPEG.
 */
import { file, write } from 'bun'
import { join } from 'node:path'

// The app's copy of sharp: bench/ is not a workspace package, and the version must match the app's.
import sharp from '../../packages/app/node_modules/sharp'
import { CACHE_DIR } from './env'

type Size = readonly [width: number, height: number]

/** YouTube's thumbnail names and sizes (the numbered frames share the small sizes). */
const THUMBNAILS = [
	['default', [120, 90]],
	['mqdefault', [320, 180]],
	['hqdefault', [480, 360]],
	['sddefault', [640, 480]],
	['maxresdefault', [1280, 720]],
	['hq720', [1280, 720]],
	['1', [120, 90]],
	['2', [120, 90]],
	['3', [120, 90]],
	['mq1', [320, 180]],
	['mq2', [320, 180]],
	['mq3', [320, 180]],
] as const satisfies readonly (readonly [string, Size])[]

/** A storyboard sheet: 5×5 frames of 160×90 (storyboard3_L2). */
const STORYBOARD: Size = [800, 450]

const AVATAR: Size = [176, 176]

/** Park–Miller: deterministic grain without bitwise arithmetic. */
const MODULUS = 2_147_483_647

/** A deterministic "photo" with smooth regions, an edge and grain. */
function photo([width, height]: Size, seed: number): Uint8Array {
	const pixels = new Uint8Array(width * height * 3)
	let noise = seed

	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const u = x / width
			const v = y / height
			const blob = Math.hypot(u - 0.6, v - 0.4) < 0.25 ? 60 : 0
			const stripe = Math.sin((u + v * 0.3) * 18 + seed) * 25
			noise = (noise * 16_807) % MODULUS
			const grain = (noise % 12) - 6
			const offset = (y * width + x) * 3

			pixels[offset] = 90 + u * 120 + stripe + grain + blob
			pixels[offset + 1] = 60 + v * 140 - stripe / 2 + grain
			pixels[offset + 2] = 140 - u * 60 + v * 40 + grain + blob / 2
		}
	}

	return pixels
}

async function encode(size: Size, seed: number, format: 'jpeg' | 'webp'): Promise<Uint8Array> {
	const raw = sharp(photo(size, seed), { raw: { width: size[0], height: size[1], channels: 3 } })
	const encoded = format === 'jpeg' ? raw.jpeg({ quality: 85 }) : raw.webp({ quality: 80 })
	const buffer = await encoded.toBuffer()

	return new Uint8Array(buffer)
}

async function cached(
	name: string,
	make: { size: Size; seed: number; format: 'jpeg' | 'webp' },
): Promise<Uint8Array> {
	const stored = file(join(CACHE_DIR, 'fixtures', name))

	if (await stored.exists()) {
		const bytes = await stored.bytes()

		return bytes
	}

	const bytes = await encode(make.size, make.seed, make.format)
	await write(stored, bytes)

	return bytes
}

export interface Fixtures {
	jpeg: Map<string, Uint8Array>
	webp: Map<string, Uint8Array>
	storyboard: Uint8Array
	avatar: Uint8Array
}

export async function loadFixtures(): Promise<Fixtures> {
	const thumbnails = await Promise.all(
		THUMBNAILS.map(async ([name, size], index) => {
			const [jpeg, webp] = await Promise.all([
				cached(`${name}.jpg`, { size, seed: index + 2, format: 'jpeg' }),
				cached(`${name}.webp`, { size, seed: index + 2, format: 'webp' }),
			])

			return { name, jpeg, webp }
		}),
	)

	const [storyboard, avatar] = await Promise.all([
		cached('storyboard.jpg', { size: STORYBOARD, seed: 99, format: 'jpeg' }),
		cached('avatar.jpg', { size: AVATAR, seed: 7, format: 'jpeg' }),
	])

	return {
		jpeg: new Map(thumbnails.map(({ name, jpeg }) => [name, jpeg])),
		webp: new Map(thumbnails.map(({ name, webp }) => [name, webp])),
		storyboard,
		avatar,
	}
}
