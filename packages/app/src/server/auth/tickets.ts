import { CryptoHasher } from 'bun'

import { constantTimeEqual } from '../http'

/** How long a playback ticket stays valid after it is issued or renewed. */
export const TICKET_TTL_SECONDS = 15 * 60

/** Renewals chain from the first ticket's issue time and stop this long after it. */
export const TICKET_MAX_LIFETIME_SECONDS = 6 * 60 * 60

const TICKET_FORMAT =
	/^(?<iat>\d{1,12})\.(?<exp>\d{1,12})\.(?<videoId>[A-Za-z0-9_-]{11})\.(?<signature>[A-Za-z0-9_-]{43})$/u

const HKDF_INFO = new TextEncoder().encode('sousvide ticket v1')

export interface TicketsOptions {
	/** The first secret signs; all of them verify (the same rotation rule as the token service). */
	secrets: readonly string[]
	now?: () => number
}

export interface Tickets {
	/** A ticket for `videoId`, bound to `clientKey` (see `clientKey` in limits.ts). */
	signTicket: (videoId: string, clientKey: string) => string
	/** True for an unexpired ticket with a valid signature for `clientKey`, bound to `videoId` when one is given. */
	verifyTicket: (ticket: string | null, videoId: string | null, clientKey: string) => boolean
	/** A fresh ticket for an authentic one, even expired, keeping its `iat`; null once the 6 hour cap is reached. */
	renewTicket: (ticket: string | null, videoId: string, clientKey: string) => string | null
}

/** A signing key for tickets, derived from an auth secret so the raw secret never signs them. */
async function deriveKey(secret: string): Promise<Uint8Array> {
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		'HKDF',
		false,
		['deriveBits'],
	)

	const bits = await crypto.subtle.deriveBits(
		{ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: HKDF_INFO },
		material,
		256,
	)

	return new Uint8Array(bits)
}

interface Claims {
	videoId: string
	iat: number
	exp: number
	clientKey: string
}

function sign(key: Uint8Array, { videoId, iat, exp, clientKey }: Claims): string {
	return new CryptoHasher('sha256', key)
		.update(`v1|${videoId}|${iat}|${exp}|${clientKey}`)
		.digest('base64url')
}

/**
 * Short-lived tickets that let an anonymous visitor on a public instance use `/player/*` after
 * loading a watch page. A ticket is `<iat>.<exp>.<videoId>.<signature>`, signed with HMAC-SHA256
 * over `v1|<videoId>|<iat>|<exp>|<clientKey>` using a key derived (HKDF) from an auth secret, so a
 * ticket works only from the network it was issued to. The proxy cannot know the video id of an
 * opaque googlevideo URL, so it accepts any video id; the per-video routes pin it.
 */
export async function createTickets({
	secrets,
	now = () => Date.now(),
}: TicketsOptions): Promise<Tickets> {
	const keys = await Promise.all(
		secrets.map(async (secret) => {
			const key = await deriveKey(secret)

			return key
		}),
	)

	const first = keys.at(0)

	if (first === undefined) {
		throw new Error('At least one auth secret is required')
	}

	const signingKey: Uint8Array = first

	function issue(videoId: string, clientKey: string, iat: number): string {
		const exp = Math.min(
			Math.floor(now() / 1000) + TICKET_TTL_SECONDS,
			iat + TICKET_MAX_LIFETIME_SECONDS,
		)

		return `${iat}.${exp}.${videoId}.${sign(signingKey, { videoId, iat, exp, clientKey })}`
	}

	function authentic(
		ticket: string | null,
		videoId: string | null,
		clientKey: string,
	): { iat: number; exp: number } | null {
		const match = ticket === null ? null : TICKET_FORMAT.exec(ticket)

		if (!match) {
			return null
		}

		const {
			iat: rawIat = '',
			exp: rawExp = '',
			videoId: ticketVideoId = '',
			signature = '',
		} = match.groups ?? {}

		const iat = Number(rawIat)
		const exp = Number(rawExp)

		if (exp > iat + TICKET_MAX_LIFETIME_SECONDS) {
			return null
		}

		if (videoId !== null && videoId !== ticketVideoId) {
			return null
		}

		// Check every key, with no early exit, so timing does not reveal which one matched.
		let valid = false

		for (const key of keys) {
			const expected = sign(key, { videoId: ticketVideoId, iat, exp, clientKey })
			valid = constantTimeEqual(signature, expected) || valid
		}

		return valid ? { iat, exp } : null
	}

	return {
		signTicket: (videoId, clientKey) => issue(videoId, clientKey, Math.floor(now() / 1000)),
		verifyTicket(ticket, videoId, clientKey) {
			const claims = authentic(ticket, videoId, clientKey)

			return claims !== null && claims.exp > Math.floor(now() / 1000)
		},
		renewTicket(ticket, videoId, clientKey) {
			// A sleeping page may miss its renewal timer. The same client could have renewed on
			// time or could mint a new ticket from the same address.
			const claims = authentic(ticket, videoId, clientKey)

			if (claims === null || Math.floor(now() / 1000) >= claims.iat + TICKET_MAX_LIFETIME_SECONDS) {
				return null
			}

			return issue(videoId, clientKey, claims.iat)
		},
	}
}
