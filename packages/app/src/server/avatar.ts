/**
 * User avatars (decision D3): every image, uploaded or imported, is re-encoded by sharp into two
 * square WebPs and stored in `user_avatars`. Re-encoding strips metadata (EXIF GPS), neutralises
 * polyglot files and bounds what the serving route ever hands out.
 */

import { CryptoHasher } from 'bun'

import { and, eq } from 'drizzle-orm'
import sharp from 'sharp'

import { userCache } from './auth/user-cache'
import { db } from './db'
import { userAvatarsTable, usersTable } from './db/schema/users'
import { HttpError } from './http'

/*
 * Restrict libvips itself so a sniffing mistake cannot reach another decoder. Verified with
 * sharp 0.35.4 / libvips 8.18.6 by decoding all five formats: VipsForeignLoadJpegBuffer,
 * VipsForeignLoadPngBuffer, VipsForeignLoadWebpBuffer, VipsForeignLoadNsgifBuffer and
 * VipsForeignLoadHeifBuffer. File loaders stay blocked; avatars only enter as bytes.
 */
sharp.block({ operation: ['VipsForeignLoad'] })

sharp.unblock({
	operation: [
		'VipsForeignLoadJpegBuffer',
		'VipsForeignLoadPngBuffer',
		'VipsForeignLoadWebpBuffer',
		'VipsForeignLoadNsgifBuffer',
		'VipsForeignLoadHeifBuffer',
	],
})

export type AvatarSource = 'upload' | 'gravatar'

export type AvatarSize = 'large' | 'small'

/** Pixels per stored size; the serving route takes `?s=64` for the small one. */
export const AVATAR_PIXELS = { large: 256, small: 64 } as const satisfies Record<AvatarSize, number>

/**
 * Decoded pixels an input may hold. A 40 MP decode is about 160 MB of RGBA, the most one upload is
 * allowed to cost; a decompression bomb claims far more in its header and is refused unread.
 */
const MAX_INPUT_PIXELS = 40_000_000

const WEBP_QUALITY = 82

type ImageFormat = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif'

function ascii(bytes: Uint8Array, offset: number, text: string): boolean {
	if (bytes.length < offset + text.length) {
		return false
	}

	for (let index = 0; index < text.length; index += 1) {
		if (bytes[offset + index] !== text.codePointAt(index)) {
			return false
		}
	}

	return true
}

/**
 * The container format from the first bytes, never from the file name or `Content-Type`. Null for
 * anything but the five accepted raster formats (SVG and HTML can run script when opened directly).
 */
export function detectImageFormat(bytes: Uint8Array): ImageFormat | null {
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return 'jpeg'
	}

	if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG\r\n\u001A\n')) {
		return 'png'
	}

	if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) {
		return 'gif'
	}

	if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
		return 'webp'
	}

	/*
	 * An ftyp box has a size, type, major brand, minor version and optional four-byte brands.
	 * Bound brand scanning to the complete box so text elsewhere cannot claim to be AVIF.
	 */
	if (ascii(bytes, 4, 'ftyp') && bytes.length >= 16) {
		const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)

		if (boxSize < 16 || boxSize > bytes.length || boxSize % 4 !== 0) {
			return null
		}

		if (ascii(bytes, 8, 'avif') || ascii(bytes, 8, 'avis')) {
			return 'avif'
		}

		for (let offset = 16; offset < boxSize; offset += 4) {
			if (ascii(bytes, offset, 'avif')) {
				return 'avif'
			}
		}
	}

	return null
}

/** Plain `Uint8Array`s (not sharp's `Buffer`s), ready for bun:sqlite and `Response`. */
export interface AvatarImages {
	large: Uint8Array<ArrayBuffer>
	small: Uint8Array<ArrayBuffer>
}

/**
 * Re-encodes an untrusted image into the two square WebPs we store. sharp reads the header first
 * and refuses anything over `limitInputPixels` before decoding a pixel; a corrupt or truncated file
 * fails the same way (`failOn: 'warning'`, the default). Only the first frame of an animation is
 * kept, EXIF orientation is applied, and no metadata survives: sharp writes none unless asked.
 */
export async function processAvatar(bytes: Uint8Array): Promise<AvatarImages> {
	const format = detectImageFormat(bytes)

	if (format === null) {
		throw new HttpError(400, 'UNSUPPORTED_IMAGE', 'Use a JPEG, PNG, WebP, GIF or AVIF image')
	}

	let large: Uint8Array

	try {
		const input = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 })
		const metadata = await input.metadata()

		// Sharp reports AVIF as HEIF; require AV1 so HEVC images cannot pass as AVIF.
		const matches =
			format === 'avif'
				? metadata.format === 'heif' && metadata.compression === 'av1'
				: metadata.format === format

		if (!matches) {
			throw new Error('Decoded format does not match the image signature')
		}

		large = await input
			.rotate()
			.resize(AVATAR_PIXELS.large, AVATAR_PIXELS.large, { fit: 'cover' })
			.webp({ quality: WEBP_QUALITY })
			.toBuffer()
	} catch (error) {
		if (error instanceof Error && error.message.includes('pixel limit')) {
			throw new HttpError(400, 'IMAGE_TOO_LARGE', 'Use an image of at most 40 megapixels')
		}

		throw new HttpError(400, 'INVALID_IMAGE', 'This file could not be read as an image')
	}

	// The small size comes from the large one: the untrusted input is decoded exactly once.
	const small = await sharp(large)
		.resize(AVATAR_PIXELS.small, AVATAR_PIXELS.small)
		.webp({ quality: WEBP_QUALITY })
		.toBuffer()

	return { large: new Uint8Array(large), small: new Uint8Array(small) }
}

export function avatarPath(userId: string, etag: string): string {
	return `/avatars/${userId}/${etag}.webp`
}

/**
 * Re-encodes and stores `bytes` as the user's avatar, replacing any previous one, and returns the
 * new serving path. The etag is a hash of the stored image, so a changed avatar gets a new URL
 * while browsers keep caching the old one for as long as they like. With `overwrite: false`,
 * keeps any existing avatar and returns null when the conditional insert loses the race.
 */
export function setAvatar(userId: string, bytes: Uint8Array, source: AvatarSource): Promise<string>
export function setAvatar(
	userId: string,
	bytes: Uint8Array,
	options: { source: AvatarSource; overwrite: false },
): Promise<string | null>
export async function setAvatar(
	userId: string,
	bytes: Uint8Array,
	options: AvatarSource | { source: AvatarSource; overwrite: false },
): Promise<string | null> {
	const { source, overwrite } =
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- distinguishes the typed source shorthand from conditional-save options
		typeof options === 'string' ? { source: options, overwrite: true } : options

	const { large, small } = await processAvatar(bytes)
	const etag = new CryptoHasher('sha256').update(large).digest('hex').slice(0, 16)
	const avatarUrl = avatarPath(userId, etag)
	const image = { source, etag, large, small, updatedAt: new Date() }

	const stored = db.transaction(
		(tx) => {
			const insert = tx.insert(userAvatarsTable).values({ userId, ...image })

			const result = overwrite
				? insert.onConflictDoUpdate({ target: userAvatarsTable.userId, set: image }).run()
				: insert.onConflictDoNothing({ target: userAvatarsTable.userId }).run()

			if (result.changes === 0) {
				return false
			}

			tx.update(usersTable).set({ avatarUrl }).where(eq(usersTable.id, userId)).run()

			return true
		},
		{ behavior: 'immediate' },
	)

	if (stored) {
		userCache.delete(userId)
	}

	return stored ? avatarUrl : null
}

/** Deletes the avatar; the UI falls back to initials. */
export function removeAvatar(userId: string): void {
	db.transaction(
		(tx) => {
			tx.delete(userAvatarsTable).where(eq(userAvatarsTable.userId, userId)).run()
			tx.update(usersTable).set({ avatarUrl: null }).where(eq(usersTable.id, userId)).run()
		},
		{ behavior: 'immediate' },
	)
	userCache.delete(userId)
}

/** The stored WebP for the serving route, or null when the user has no avatar with that etag. */
export function getAvatarImage(
	userId: string,
	etag: string,
	size: AvatarSize,
): Uint8Array<ArrayBuffer> | null {
	const row = db
		.select({ image: userAvatarsTable[size] })
		.from(userAvatarsTable)
		.where(and(eq(userAvatarsTable.userId, userId), eq(userAvatarsTable.etag, etag)))
		.get()

	return row?.image ?? null
}

/** Where the current avatar came from, so the settings page can offer "Refresh from Gravatar". */
export function getAvatarSource(userId: string): AvatarSource | null {
	const row = db
		.select({ source: userAvatarsTable.source })
		.from(userAvatarsTable)
		.where(eq(userAvatarsTable.userId, userId))
		.get()

	return row?.source ?? null
}
