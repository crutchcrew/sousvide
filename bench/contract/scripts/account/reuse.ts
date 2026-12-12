/*
 * Refresh-token reuse after the grace period, which a run can't wait out: `setup` writes a session
 * whose first refresh token was rotated an hour ago. Replaying it revokes the session, and Bun then
 * refuses the session's access token at once.
 */
import { CryptoHasher } from 'bun'

import { AUTH_SECRET, seededUserId } from '../../../lib/env'
import type { Step } from '../../lib/script'
import { post, REFRESH } from './common'

const USER_ID = seededUserId(905)

const SESSION_ID = 'contractReuseSession0001'

/** Written an hour before the run, outside its window: both stacks' copies show it as it is. */
const SETUP_AT = Date.now() - 3_600_000

const ROTATED = 'contractRotatedRefreshToken0123456789abcdef'

const CURRENT = 'contractCurrentRefreshToken0123456789abcdef'

function sha256(text: string): string {
	return new CryptoHasher('sha256').update(text).digest('hex')
}

function base64url(bytes: Uint8Array): string {
	return bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
}

function base64urlJson(value: Record<string, string | number>): string {
	return base64url(new TextEncoder().encode(JSON.stringify(value)))
}

/** An access token for the session, signed as `tokenService.signAccess` signs one. */
function accessToken(): string {
	const issuedAt = Math.floor(Date.now() / 1000)
	const header = base64urlJson({ alg: 'HS256', kid: sha256(AUTH_SECRET).slice(0, 16) })

	const payload = base64urlJson({
		sid: SESSION_ID,
		sub: USER_ID,
		iat: issuedAt,
		exp: issuedAt + 600,
	})

	const signature = new CryptoHasher('sha256', AUTH_SECRET).update(`${header}.${payload}`).digest()

	return `${header}.${payload}.${base64url(signature)}`
}

const ACCESS = accessToken()

export const reuseSetup = [
	`INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, client) VALUES ('${SESSION_ID}', '${USER_ID}', ${SETUP_AT + 365 * 86_400_000}, ${SETUP_AT}, ${SETUP_AT + 1000}, 'ios')`,
	`INSERT INTO refresh_tokens (hash, sessionId, createdAt, rotatedAt) VALUES ('${sha256(ROTATED)}', '${SESSION_ID}', ${SETUP_AT}, ${SETUP_AT + 1000})`,
	`INSERT INTO refresh_tokens (hash, sessionId, createdAt, rotatedAt) VALUES ('${sha256(CURRENT)}', '${SESSION_ID}', ${SETUP_AT + 1000}, NULL)`,
]

function bunReads(name: string): Step {
	return {
		name: `Bun live-count ${name}`,
		path: '/api/feed/live-count',
		as: 'anonymous',
		headers: { authorization: `Bearer ${ACCESS}` },
	}
}

export const reuse: Step[] = [
	bunReads('before the reuse'),
	post('refresh: a token rotated an hour ago', REFRESH, { json: { refreshToken: ROTATED } }),
	bunReads('after the reuse'),
	post('refresh: the current token after the reuse', REFRESH, { json: { refreshToken: CURRENT } }),
]
