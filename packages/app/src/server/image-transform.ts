import { invariant } from '@crutchcrew/invariant'

import {
	BANNER_HEIGHT,
	BANNER_WIDTH,
	FALLBACK_THUMBNAIL_WIDTHS,
	PLAYLIST_THUMBNAIL_WIDTHS,
	SHORT_THUMBNAIL_WIDTHS,
	THUMBNAIL_WIDTHS,
} from '#/lib/image-widths'

import type { ImageCache } from './image-cache'

export interface ParsedTransform {
	src: string
	width?: number
	height?: number
	format?: string
	quality?: number | string | null
}

export interface ProducedImage {
	bytes: Uint8Array<ArrayBuffer>
	format: string
}

/* Astro derives each height from the component's aspect ratio and rounds it. */
function sizesFor(widths: number[], ratio: number): string[] {
	return widths.map((width) => `${width}x${Math.round(width / ratio)}`)
}

const REMOTE_SIZES = new Set([
	...sizesFor(THUMBNAIL_WIDTHS, 16 / 9),
	...sizesFor(PLAYLIST_THUMBNAIL_WIDTHS, 16 / 9),
	...sizesFor(SHORT_THUMBNAIL_WIDTHS, 9 / 16),
	...sizesFor(FALLBACK_THUMBNAIL_WIDTHS, 4 / 3),
])

const REMOTE_WIDTHS = new Set([
	...THUMBNAIL_WIDTHS,
	...PLAYLIST_THUMBNAIL_WIDTHS,
	...SHORT_THUMBNAIL_WIDTHS,
	...FALLBACK_THUMBNAIL_WIDTHS,
])

/* `href` is the source; the rest are the transform parseURL reads from a URL the app renders. */
const ALLOWED_PARAMS = new Set(['href', 'w', 'h', 'f'])

/**
 * Whether the request carries only the parameters the app renders. Anything else (`q`, `fit`,
 * `position`, `background`) would let a caller steer the encoder.
 */
export function hasOnlyRenderedParams(searchParams: URLSearchParams): boolean {
	return [...searchParams.keys()].every((name) => ALLOWED_PARAMS.has(name))
}

/**
 * Whether a transform is one the app renders, so the endpoint cannot be used as a free resizer:
 * webp at a known thumbnail width (and height, when given), or the banner size for a local image.
 */
export function isAllowedTransform(
	transform: ParsedTransform,
	{ local }: { local: boolean },
): boolean {
	const { width, height, format, quality } = transform

	/* Astro's parseURL reports an absent `q` as null. */
	if (format !== 'webp' || (quality ?? undefined) !== undefined || width === undefined) {
		return false
	}

	if (local) {
		return width === BANNER_WIDTH && height === BANNER_HEIGHT
	}

	return height === undefined ? REMOTE_WIDTHS.has(width) : REMOTE_SIZES.has(`${width}x${height}`)
}

/** What makes two transforms produce the same bytes. */
export function transformKey({ src, width, height, format, quality }: ParsedTransform): string {
	return `${src}|${width ?? ''}|${height ?? ''}|${format ?? ''}|${quality ?? ''}`
}

export interface ImageResolver {
	/** Cached bytes when present; otherwise one `produce` call shared by every concurrent caller. */
	resolve: (
		key: string,
		produce: () => Promise<ProducedImage | null>,
	) => Promise<ProducedImage | null>
}

/**
 * `cache` is null when this process must not touch the cache directory (the engine owns it): every
 * request then produces, still once per key at a time.
 */
export function createImageResolver(cache: ImageCache | null): ImageResolver {
	const inFlight = new Map<string, Promise<ProducedImage | null>>()

	async function load(
		key: string,
		produce: () => Promise<ProducedImage | null>,
	): Promise<ProducedImage | null> {
		const cached = (await cache?.get(key)) ?? null

		if (cached !== null) {
			return cached
		}

		const produced = await produce()

		if (produced !== null && cache !== null) {
			// A full or read-only disk must not turn a finished transform into a 500: serve it uncached.
			try {
				await cache.put(key, produced.bytes, produced.format)
			} catch (error) {
				invariant.warn('[image] cache write failed', error)
			}
		}

		return produced
	}

	return {
		async resolve(key, produce) {
			let shared = inFlight.get(key)

			if (shared === undefined) {
				shared = load(key, produce).finally(() => {
					inFlight.delete(key)
				})

				inFlight.set(key, shared)
			}

			const image = await shared

			return image
		},
	}
}
