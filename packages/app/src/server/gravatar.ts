/**
 * One-time Gravatar import (decision D3): the server fetches the image and stores it through the
 * avatar pipeline, so the browser never talks to Gravatar and the email is never kept.
 */

import { CryptoHasher } from 'bun'

import { invariant } from '@crutchcrew/invariant'

import { processAvatar, setAvatar } from './avatar'
import { HttpError } from './http'
import { BODY_LIMITS, LIMITS, rateLimit } from './limits'

const GRAVATAR_TIMEOUT_MS = 5000

/** Gravatar answers with one hop (`gravatar.com` → `secure.gravatar.com` or a CDN host); more is suspect. */
const GRAVATAR_MAX_REDIRECTS = 3

/**
 * Where Gravatar keeps the image for `email`: the SHA-256 of the trimmed, lowercased address.
 * `d=404` asks for a 404 instead of a generated placeholder when there is no account.
 */
export function gravatarUrl(email: string): URL {
	const hash = new CryptoHasher('sha256').update(email.trim().toLowerCase()).digest('hex')

	return new URL(`https://gravatar.com/avatar/${hash}?s=256&d=404`)
}

/** Redirects may only lead to Gravatar's own hosts, over https: never to a URL of the user's choosing. */
function isGravatarUrl(url: URL): boolean {
	return (
		url.protocol === 'https:' &&
		(url.hostname === 'gravatar.com' || url.hostname.endsWith('.gravatar.com'))
	)
}

function gravatarUnavailable(): HttpError {
	return new HttpError(
		502,
		'GRAVATAR_UNAVAILABLE',
		'Gravatar could not be reached. Try again later',
	)
}

/** The URL a redirect from `from` points at, or the 502 when it leaves Gravatar or goes on too long. */
function redirectTarget(response: Response, from: URL, hop: number): URL {
	const location = response.headers.get('location')
	const next = location === null ? null : URL.parse(location, from)

	if (hop >= GRAVATAR_MAX_REDIRECTS || next === null || !isGravatarUrl(next)) {
		throw gravatarUnavailable()
	}

	return next
}

/** Buffers at most `maxBytes` of the stream; leaving the loop early cancels the rest of the download. */
async function readStreamCapped(
	body: ReadableStream<Uint8Array> | null,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	if (body === null) {
		return new Uint8Array()
	}

	const chunks: Uint8Array[] = []
	let total = 0

	for await (const chunk of body) {
		total += chunk.byteLength

		if (total > maxBytes) {
			throw new HttpError(400, 'IMAGE_TOO_LARGE', 'The Gravatar image is over 2 MB')
		}

		chunks.push(chunk)
	}

	const bytes = new Uint8Array(total)
	let offset = 0

	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.byteLength
	}

	return bytes
}

/** The image from a final (non-redirect) Gravatar response, or the error it stands for. */
async function readGravatarResponse(response: Response): Promise<Uint8Array<ArrayBuffer>> {
	if (response.status === 404) {
		await response.body?.cancel()
		throw new HttpError(404, 'NO_GRAVATAR', 'No Gravatar for this email')
	}

	if (!response.ok) {
		await response.body?.cancel()
		throw gravatarUnavailable()
	}

	return readStreamCapped(response.body, BODY_LIMITS.avatar)
}

/**
 * Fetches the Gravatar image for `email` on the server. Redirects are followed by hand (at most
 * three, only to Gravatar hosts over https), the whole exchange shares one 5 s timeout, and the
 * body is capped while it streams. The email is used for the URL hash only; the errors thrown
 * here don't carry it, so nothing downstream can log it.
 */
export async function fetchGravatar(
	email: string,
	fetchFn: (url: URL, init: RequestInit) => Promise<Response> = fetch,
): Promise<Uint8Array<ArrayBuffer>> {
	const signal = AbortSignal.timeout(GRAVATAR_TIMEOUT_MS)
	let url = gravatarUrl(email)

	for (let hop = 0; ; hop += 1) {
		let response: Response

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- each hop depends on the previous Location
			response = await fetchFn(url, {
				redirect: 'manual',
				credentials: 'omit',
				referrerPolicy: 'no-referrer',
				signal,
			})
		} catch {
			throw gravatarUnavailable()
		}

		if (response.status < 300 || response.status >= 400) {
			return readGravatarResponse(response)
		}

		// oxlint-disable-next-line eslint/no-await-in-loop
		await response.body?.cancel()
		url = redirectTarget(response, url, hop)
	}
}

/**
 * The image `importGravatar` would store, as a 256 px WebP, without storing anything: the same
 * fetch limits and the same re-encoding, so bytes that pass here are exactly what a later save
 * of them produces. The welcome flow shows it as a local preview before the user commits.
 */
export async function previewGravatar(email: string): Promise<Uint8Array<ArrayBuffer>> {
	const bytes = await fetchGravatar(email)
	const { large } = await processAvatar(bytes)

	return large
}

/** Imports the user's Gravatar through the same pipeline as an upload and returns the serving path. */
export async function importGravatar(userId: string, email: string): Promise<string> {
	const bytes = await fetchGravatar(email)

	return setAvatar(userId, bytes, 'gravatar')
}

/**
 * The import registration starts for an email it just stored, after the user row is committed and
 * without holding up the response. It takes a token from the same hourly limit as a manual import
 * and logs only the outcome code: the email never reaches the log. `/welcome` re-checks for the
 * result shortly after it loads.
 */
export function importGravatarInBackground(userId: string, email: string): void {
	const limit = rateLimit(`user:${userId}:gravatar`, LIMITS.gravatarImport, `user:${userId}`)

	if (!limit.allowed) {
		return
	}

	// oxlint-disable-next-line eslint/no-void -- fire and forget: the outcome is logged, never awaited
	void importQuietly(userId, email)
}

async function importQuietly(userId: string, email: string): Promise<void> {
	try {
		const bytes = await fetchGravatar(email)

		await setAvatar(userId, bytes, { source: 'gravatar', overwrite: false })
	} catch (error) {
		if (error instanceof HttpError) {
			const log = error.code === 'NO_GRAVATAR' ? invariant.debug : invariant.warn
			log(`[gravatar] import after registration user=${userId}: ${error.code}`)
		} else {
			invariant.warn(`[gravatar] import after registration user=${userId} failed:`, error)
		}
	}
}
