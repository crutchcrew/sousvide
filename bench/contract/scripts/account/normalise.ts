/* What can't be equal between the stacks but must keep its shape: hashes, expiries, avatars. */
import { Buffer } from 'node:buffer'

const DAY_MS = 86_400_000

/** Bun's argon2id parameters; the salt and hash differ by stack, the format must not. */
const ARGON2 = /\$argon2id\$v=19\$m=65536,t=2,p=1\$[A-Za-z0-9+/]{43}\$[A-Za-z0-9+/]{43}/gu

/** The session lifetimes (`LIFETIMES`): an expiry this far ahead was written by the run. */
const LIFETIME_DAYS = [30, 90, 365]

/** An expiry the run wrote (its own clock plus a lifetime), as `<+Nd>`. */
function lifetime(ms: number): string | null {
	const now = Date.now()

	for (const days of LIFETIME_DAYS) {
		if (Math.abs(ms - (now + days * DAY_MS)) < 6 * 3_600_000) {
			return `<+${days}d>`
		}
	}

	return null
}

/** The size of a WebP image from its hex: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`). */
function webpSize(hex: string): string {
	const bytes = Uint8Array.fromHex(hex)
	const view = new DataView(bytes.buffer)
	const kind = new TextDecoder().decode(bytes.subarray(12, 16))
	const fourteenBits = 16_384

	if (kind === 'VP8 ') {
		return `${view.getUint16(26, true) % fourteenBits}x${view.getUint16(28, true) % fourteenBits}`
	}

	if (kind === 'VP8L') {
		const bits = view.getUint32(21, true)

		return `${(bits % fourteenBits) + 1}x${(Math.floor(bits / fourteenBits) % fourteenBits) + 1}`
	}

	const width = 1 + view.getUint16(24, true) + (bytes[26] ?? 0) * 65_536
	const height = 1 + view.getUint16(27, true) + (bytes[29] ?? 0) * 65_536

	return `${width}x${height}`
}

const AVATAR_ROW = /<blob (?<large>[0-9a-f]*)>,<blob (?<small>[0-9a-f]*)>/u

/**
 * An access token as the user and session it names. It is a JWT signed over `iat` in whole seconds,
 * so two issued for one session within the same second are the same string; how many land in one
 * second depends on each stack's speed, which would make the captured names they mask as differ.
 */
function accessClaims(jwt: string): string {
	const payload = Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')
	const sub = /"sub":"(?<value>[^"]*)"/u.exec(payload)?.groups?.value
	const sid = /"sid":"(?<value>[^"]*)"/u.exec(payload)?.groups?.value

	return sub === undefined || sid === undefined ? jwt : `<access sub=${sub} sid=${sid}>`
}

export function normalise(text: string): string {
	return (
		text
			.replaceAll(
				/"accessToken":"(?<jwt>[\w-]+\.[\w-]+\.[\w-]+)"/gu,
				(_match, jwt: string) => `"accessToken":"${accessClaims(jwt)}"`,
			)
			.replaceAll(ARGON2, '$argon2id$v=19$m=65536,t=2,p=1$<salt>$<hash>')
			.replaceAll(
				/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/gu,
				(iso) => lifetime(Date.parse(iso)) ?? iso,
			)
			.replaceAll(/(?<!\d)\d{13}(?!\d)/gu, (ms) => lifetime(Number(ms)) ?? ms)
			// An avatar's bytes (sharp's or the engine's) and the etag named after them
			.replaceAll(/(?<path>\/avatars\/[^/"]+\/)[0-9a-f]{16}\.webp/gu, '$<path><etag>.webp')
			.replaceAll(
				/"upload","[0-9a-f]{16}",<blob (?<large>52494646[0-9a-f]*)>,<blob (?<small>52494646[0-9a-f]*)>/gu,
				(...match: unknown[]) => {
					const { large = '', small = '' } = AVATAR_ROW.exec(String(match[0]))?.groups ?? {}

					return `"upload","<etag>",<webp ${webpSize(large)}>,<webp ${webpSize(small)}>`
				},
			)
	)
}
