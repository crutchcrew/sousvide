// oxlint-disable eslint/max-lines

import { CryptoHasher } from 'bun'

import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { jwtVerify, SignJWT } from 'jose'

import { refreshTokensTable, sessionsTable } from '../db/schema/users'
import type { LibraryDb as Db } from '../db/types'
import { deriveKey } from './secrets'

export const ACCESS_TTL_SECONDS = 10 * 60

const CLOCK_TOLERANCE_SECONDS = 30

const GRACE_MS = 30_000

/**
 * Rotated hashes kept per family for reuse detection. Reuse is only detected for retained hashes: a
 * stale token replayed after its hash was pruned reads as `invalid`, which signs that client out but
 * does not revoke the family. So a thief who keeps rotating a stolen token (at most every 30 s) while
 * the real client is offline for 100+ min keeps the session; the real client is only signed out.
 * The common case, a thief and the client both refreshing within minutes, involves recent hashes and
 * revokes the family. RFC 9700 4.14.2 sets no retention window, and Supabase Auth prunes rotated
 * tokens after 24 h with the same gap. 200 is about 33 h at the 10 min access-token cadence. Closing
 * the gap fully would mean encoding the family id in the token, so any stale token revokes it.
 */
const MAX_ROTATED_HASHES = 200

const DAY_MS = 86_400_000

const CLIENTS = ['web', 'ios', 'tvos'] as const

export type SessionClient = (typeof CLIENTS)[number]

/**
 * Session lifetimes per client. The apps have no cookie jar to clear and a person rarely signs a
 * phone or a TV in again, so their sessions live longer than the browser's.
 */
export const LIFETIMES: Record<SessionClient, { idleMs: number; absoluteMs: number }> = {
	web: { idleMs: 30 * DAY_MS, absoluteMs: 90 * DAY_MS },
	ios: { idleMs: 90 * DAY_MS, absoluteMs: 365 * DAY_MS },
	tvos: { idleMs: 90 * DAY_MS, absoluteMs: 365 * DAY_MS },
}

export interface SessionSummary {
	id: string
	client: SessionClient
	deviceName: string | null
	userAgent: string | null
	createdAt: Date
	lastUsedAt: Date | null
	expiresAt: Date
}

export interface SessionMeta {
	client: SessionClient
	deviceName?: string | null
	appVersion?: string | null
}

/** A newly created session and the first refresh token for it. */
export interface NewSession {
	sessionId: string
	refreshToken: string
	expiresAt: Date
}

/** A revoked session's access token can't outlive its expiry plus the verification tolerance. */
const REVOKED_WINDOW_MS = (ACCESS_TTL_SECONDS + CLOCK_TOLERANCE_SECONDS) * 1000

export interface AccessClaims {
	/** User id. */
	sub: string
	/** Session id. */
	sid: string
}

export type RotateResult =
	| { status: 'rotated'; refreshToken: string; claims: AccessClaims; expiresAt: Date }
	/**
	 * `refreshToken` is the token the client should now hold when this call can name it: the winner's
	 * successor for a replayed parent, or the presented token itself while it is still current.
	 */
	| { status: 'grace'; claims: AccessClaims; expiresAt: Date; refreshToken?: string }
	| { status: 'reuse' }
	| { status: 'invalid' }

/** Revoked session ids, kept until their access tokens have expired. Swappable for a shared store. */
export interface RevokedSessions {
	add: (sessionId: string, revokedAt: number) => void
	has: (sessionId: string) => boolean
}

export function createRevokedSessions(now: () => number = () => Date.now()): RevokedSessions {
	const entries = new Map<string, number>()

	return {
		add(sessionId, revokedAt) {
			// The later window wins: an event the engine resends, or one that arrives after a newer
			// revocation of the same session, never shortens it
			entries.set(sessionId, Math.max(entries.get(sessionId) ?? 0, revokedAt + REVOKED_WINDOW_MS))

			if (entries.size > 256) {
				const currentTime = now()

				// Sweep in batches so stale ids cannot accumulate indefinitely.
				for (const [id, until] of entries) {
					if (until <= currentTime) {
						entries.delete(id)
					}
				}
			}
		},
		has(sessionId) {
			const until = entries.get(sessionId)

			if (until === undefined) {
				return false
			}

			if (until > now()) {
				return true
			}

			entries.delete(sessionId)

			return false
		},
	}
}

interface Key {
	kid: string
	secret: Uint8Array
}

function sha256Hex(value: string): string {
	return new CryptoHasher('sha256').update(value).digest('hex')
}

/**
 * The refresh token that follows `parent` in session `sessionId`. It is derived rather than random so
 * a client that lost the response of a rotation can replay the parent and receive the same successor
 * again: the server needs no plaintext, only the hash it already stores.
 */
function successorToken(key: Uint8Array, sessionId: string, parent: string): string {
	return new CryptoHasher('sha256', key).update(`${sessionId}\0${parent}`).digest('base64url')
}

/** The unrotated successor of `parent` under any known secret, or undefined when there is none. */
function findSuccessor(
	tx: Db,
	parent: { sessionId: string; token: string },
	successorKeys: Uint8Array[],
): string | undefined {
	const candidates = successorKeys.map((key) => successorToken(key, parent.sessionId, parent.token))

	const hashes = candidates.map((candidate) => sha256Hex(candidate))

	const live = tx
		.select({ hash: refreshTokensTable.hash })
		.from(refreshTokensTable)
		.where(and(inArray(refreshTokensTable.hash, hashes), isNull(refreshTokensTable.rotatedAt)))
		.get()

	return candidates.find((candidate) => sha256Hex(candidate) === live?.hash)
}

function randomToken(bytes: number): string {
	return crypto.getRandomValues(new Uint8Array(bytes)).toBase64({
		alphabet: 'base64url',
		omitPadding: true,
	})
}

function toKeys(secrets: readonly string[]): Key[] {
	if (secrets.length === 0) {
		throw new Error('At least one auth secret is required')
	}

	return secrets.map((secret) => {
		if (secret.length < 32) {
			throw new Error('Auth secrets must be at least 32 characters')
		}

		return { kid: sha256Hex(secret).slice(0, 16), secret: new TextEncoder().encode(secret) }
	})
}

/** Short label such as "Firefox on macOS"; the raw header is never stored. */
export function summarizeUserAgent(userAgent: string | null | undefined): string | null {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!userAgent) {
		return null
	}

	// oxlint-disable-next-line eslint/no-nested-ternary
	const browser = userAgent.includes('Edg/')
		? 'Edge'
		: // oxlint-disable-next-line eslint/no-nested-ternary, eslint/require-unicode-regexp
			/OPR\/|Opera/.test(userAgent)
			? 'Opera'
			: // oxlint-disable-next-line eslint/no-nested-ternary
				userAgent.includes('Firefox/')
				? 'Firefox'
				: // oxlint-disable-next-line eslint/no-nested-ternary, eslint/require-unicode-regexp
					/Chrome\/|CriOS\//.test(userAgent)
					? 'Chrome'
					: // oxlint-disable-next-line unicorn/no-nested-ternary
						userAgent.includes('Safari/')
						? 'Safari'
						: null

	// oxlint-disable-next-line eslint/no-nested-ternary
	const os = userAgent.includes('Android')
		? 'Android'
		: // oxlint-disable-next-line eslint/no-nested-ternary, eslint/require-unicode-regexp
			/iPhone|iPad|iPod/.test(userAgent)
			? 'iOS'
			: // oxlint-disable-next-line eslint/no-nested-ternary
				userAgent.includes('Windows')
				? 'Windows'
				: // oxlint-disable-next-line eslint/no-nested-ternary, eslint/require-unicode-regexp
					/Mac OS X|Macintosh/.test(userAgent)
					? 'macOS'
					: // oxlint-disable-next-line unicorn/no-nested-ternary, eslint/require-unicode-regexp
						/Linux|X11/.test(userAgent)
						? 'Linux'
						: null

	if (browser && os) {
		return `${browser} on ${os}`
	}

	return browser ?? os
}

/** Deletes expired (absolute or idle) families and revoked ones whose access tokens are gone. */
export function sweepSessions(db: Db, now = Date.now()): number {
	const idleExpired = CLIENTS.map((client) =>
		and(
			eq(sessionsTable.client, client),
			lt(
				sql`coalesce(${sessionsTable.lastUsedAt}, ${sessionsTable.createdAt})`,
				now - LIFETIMES[client].idleMs,
			),
		),
	)

	return db
		.delete(sessionsTable)
		.where(
			or(
				// oxlint-disable-next-line unicorn/max-nested-calls
				lt(sessionsTable.expiresAt, new Date(now)),
				...idleExpired,
				// oxlint-disable-next-line unicorn/max-nested-calls
				lt(sessionsTable.revokedAt, new Date(now - REVOKED_WINDOW_MS)),
			),
		)
		.run().changes
}

export interface TokenServiceOptions {
	db: Db
	/** The first secret signs; all of them verify. */
	secrets: readonly string[]
	revoked?: RevokedSessions
	now?: () => number
}

// oxlint-disable-next-line eslint/max-lines-per-function, typescript/explicit-module-boundary-types
export function createTokenService({
	db,
	secrets,
	revoked = createRevokedSessions(),
	now = () => Date.now(),
}: TokenServiceOptions) {
	const keys = toKeys(secrets)
	// oxlint-disable-next-line eslint/prefer-destructuring
	const signingKey = keys[0]
	// Derived on first use because key derivation is async and the transactions that need it are not.
	let cachedKeys: Uint8Array[] | null = null

	async function loadSuccessorKeys(): Promise<Uint8Array[]> {
		cachedKeys ??= await Promise.all(
			secrets.map(async (secret) => {
				const key = await deriveKey(secret, 'refresh-successor')

				return key
			}),
		)

		return cachedKeys
	}

	const inFlight = new Map<string, Promise<RotateResult>>()

	// Sessions revoked shortly before a restart still have live access tokens.
	for (const row of db
		.select({ id: sessionsTable.id, revokedAt: sessionsTable.revokedAt })
		.from(sessionsTable)
		.where(
			and(
				isNotNull(sessionsTable.revokedAt),
				sql`${sessionsTable.revokedAt} > ${now() - REVOKED_WINDOW_MS}`,
			),
		)
		.all()) {
		// oxlint-disable-next-line typescript/no-non-null-assertion
		revoked.add(row.id, row.revokedAt!.getTime())
	}

	async function signAccess(claims: AccessClaims): Promise<string> {
		const issuedAt = Math.floor(now() / 1000)

		return new SignJWT({ sid: claims.sid })
			.setProtectedHeader({ alg: 'HS256', kid: signingKey.kid })
			.setSubject(claims.sub)
			.setIssuedAt(issuedAt)
			.setExpirationTime(issuedAt + ACCESS_TTL_SECONDS)
			.sign(signingKey.secret)
	}

	/** The claims of a valid, unrevoked access token, or null. Never reads the database. */
	async function verifyAccess(jwt: string): Promise<AccessClaims | null> {
		try {
			const { payload } = await jwtVerify(
				jwt,
				(header) => {
					const key = keys.find((candidate) => candidate.kid === header.kid)

					if (!key) {
						throw new Error('Unknown kid')
					}

					return key.secret
				},
				{
					algorithms: ['HS256'],
					clockTolerance: CLOCK_TOLERANCE_SECONDS,
					currentDate: new Date(now()),
					requiredClaims: ['sub', 'exp'],
				},
			)

			const { sub, sid } = payload

			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			if (typeof sub !== 'string' || typeof sid !== 'string') {
				return null
			}

			return revoked.has(sid) ? null : { sub, sid }
		} catch {
			return null
		}
	}

	function createSession(
		userId: string,
		userAgent?: string | null,
		meta?: SessionMeta,
	): NewSession {
		const client = meta?.client ?? 'web'
		const sessionId = randomToken(16)
		const refreshToken = randomToken(32)
		const at = new Date(now())
		const expiresAt = new Date(at.getTime() + LIFETIMES[client].absoluteMs)
		db.transaction(
			(tx) => {
				tx.insert(sessionsTable)
					.values({
						id: sessionId,
						userId,
						createdAt: at,
						expiresAt,
						userAgent: summarizeUserAgent(userAgent),
						client,
						deviceName: meta?.deviceName ?? null,
						appVersion: meta?.appVersion ?? null,
					})
					.run()
				tx.insert(refreshTokensTable)
					.values({ hash: sha256Hex(refreshToken), sessionId, createdAt: at })
					.run()
			},
			{ behavior: 'immediate' },
		)

		return { sessionId, refreshToken, expiresAt }
	}

	function revokeFamily(tx: Db, sessionId: string, at: number): void {
		tx.update(sessionsTable)
			.set({ revokedAt: new Date(at) })
			.where(and(eq(sessionsTable.id, sessionId), isNull(sessionsTable.revokedAt)))
			.run()
		revoked.add(sessionId, at)
	}

	function rotateOnce(presented: string, hash: string, successorKeys: Uint8Array[]): RotateResult {
		return db.transaction(
			(tx): RotateResult => {
				const at = now()

				const row = tx
					.select({
						sessionId: sessionsTable.id,
						userId: sessionsTable.userId,
						client: sessionsTable.client,
						expiresAt: sessionsTable.expiresAt,
						createdAt: sessionsTable.createdAt,
						lastUsedAt: sessionsTable.lastUsedAt,
						revokedAt: sessionsTable.revokedAt,
						rotatedAt: refreshTokensTable.rotatedAt,
					})
					.from(refreshTokensTable)
					.innerJoin(sessionsTable, eq(sessionsTable.id, refreshTokensTable.sessionId))
					.where(eq(refreshTokensTable.hash, hash))
					.get()

				if (!row || row.revokedAt) {
					return { status: 'invalid' }
				}

				const lastUsed = (row.lastUsedAt ?? row.createdAt).getTime()

				if (row.expiresAt.getTime() <= at || lastUsed + LIFETIMES[row.client].idleMs <= at) {
					return { status: 'invalid' }
				}

				const claims = { sub: row.userId, sid: row.sessionId }

				if (row.rotatedAt) {
					if (at - row.rotatedAt.getTime() <= GRACE_MS) {
						// The client that lost the response to this rotation gets the winner's token again.
						return {
							status: 'grace',
							claims,
							expiresAt: row.expiresAt,
							refreshToken: findSuccessor(
								tx,
								{ sessionId: row.sessionId, token: presented },
								successorKeys,
							),
						}
					}

					revokeFamily(tx, row.sessionId, at)

					return { status: 'reuse' }
				}

				// The session's last-used time is its last rotation, and null before the first one.
				// Inside the grace window the current token gets claims and no new token.
				// So a client can't grow the family by refreshing in a loop.
				// Reuse detection is unchanged: it only looks at tokens already rotated.
				if (row.lastUsedAt && at - row.lastUsedAt.getTime() <= GRACE_MS) {
					return { status: 'grace', claims, expiresAt: row.expiresAt, refreshToken: presented }
				}

				const refreshToken = successorToken(successorKeys[0], row.sessionId, presented)
				tx.update(refreshTokensTable)
					.set({ rotatedAt: new Date(at) })
					.where(eq(refreshTokensTable.hash, hash))
					.run()
				tx.insert(refreshTokensTable)
					.values({
						hash: sha256Hex(refreshToken),
						sessionId: row.sessionId,
						createdAt: new Date(at),
					})
					.run()

				// Keep only the newest rotated hashes of the family, which bounds the table's growth.
				// Reuse of a hash older than this finds no row and is `invalid`, not `reuse`.
				const stale = tx
					.select({ hash: refreshTokensTable.hash })
					.from(refreshTokensTable)
					.where(
						and(
							eq(refreshTokensTable.sessionId, row.sessionId),
							isNotNull(refreshTokensTable.rotatedAt),
						),
					)
					.orderBy(desc(refreshTokensTable.rotatedAt), desc(refreshTokensTable.createdAt))
					.all()
					// The cap keeps this list near MAX_ROTATED_HASHES rows, so slicing in memory is cheap.
					.slice(MAX_ROTATED_HASHES)

				if (stale.length > 0) {
					tx.delete(refreshTokensTable)
						.where(
							inArray(
								refreshTokensTable.hash,
								stale.map((entry) => entry.hash),
							),
						)
						.run()
				}

				tx.update(sessionsTable)
					.set({ lastUsedAt: new Date(at) })
					.where(eq(sessionsTable.id, row.sessionId))
					.run()

				return { status: 'rotated', refreshToken, claims, expiresAt: row.expiresAt }
			},
			{ behavior: 'immediate' },
		)
	}

	/**
	 * Exchanges a refresh token for the next one. Calls for the same token that overlap share one
	 * transaction: the first gets the new token, the others `grace` (one client holds the new cookie).
	 */
	async function rotate(refreshToken: string): Promise<RotateResult> {
		const hash = sha256Hex(refreshToken)
		const pending = inFlight.get(hash)

		if (pending) {
			return pending.then((result) =>
				result.status === 'rotated'
					? {
							status: 'grace',
							claims: result.claims,
							expiresAt: result.expiresAt,
							refreshToken: result.refreshToken,
						}
					: result,
			)
		}

		const started = loadSuccessorKeys()
			.then((successorKeys) => rotateOnce(refreshToken, hash, successorKeys))
			// oxlint-disable-next-line typescript/strict-void-return
			.finally(() => inFlight.delete(hash))

		inFlight.set(hash, started)

		return started
	}

	function revokeSession(sessionId: string): void {
		db.transaction(
			(tx) => {
				revokeFamily(tx, sessionId, now())
			},
			{ behavior: 'immediate' },
		)
	}

	/** Live sessions of the user, most recently used first. */
	function listSessions(userId: string): SessionSummary[] {
		const at = now()

		const live = and(
			eq(sessionsTable.userId, userId),
			isNull(sessionsTable.revokedAt),
			gt(sessionsTable.expiresAt, new Date(at)),
		)

		return db
			.select({
				id: sessionsTable.id,
				client: sessionsTable.client,
				deviceName: sessionsTable.deviceName,
				userAgent: sessionsTable.userAgent,
				createdAt: sessionsTable.createdAt,
				lastUsedAt: sessionsTable.lastUsedAt,
				expiresAt: sessionsTable.expiresAt,
			})
			.from(sessionsTable)
			.where(live)
			.all()
			.filter(
				(row) => (row.lastUsedAt ?? row.createdAt).getTime() + LIFETIMES[row.client].idleMs > at,
			)
			.toSorted(
				(a, b) => (b.lastUsedAt ?? b.createdAt).getTime() - (a.lastUsedAt ?? a.createdAt).getTime(),
			)
	}

	/** Revokes the session only when it belongs to the user; returns whether it did. */
	function revokeOwnSession(userId: string, sessionId: string): boolean {
		return db.transaction(
			(tx) => {
				const row = tx
					.select({ id: sessionsTable.id })
					.from(sessionsTable)
					.where(
						and(
							eq(sessionsTable.id, sessionId),
							eq(sessionsTable.userId, userId),
							isNull(sessionsTable.revokedAt),
						),
					)
					.get()

				if (!row) {
					return false
				}

				revokeFamily(tx, sessionId, now())

				return true
			},
			{ behavior: 'immediate' },
		)
	}

	function revokeAllSessions(userId: string, { except }: { except?: string } = {}): void {
		db.transaction(
			(tx) => {
				const at = now()

				const rows = tx
					.select({ id: sessionsTable.id })
					.from(sessionsTable)
					.where(
						and(
							eq(sessionsTable.userId, userId),
							isNull(sessionsTable.revokedAt),
							// oxlint-disable-next-line typescript/strict-boolean-expressions
							except ? ne(sessionsTable.id, except) : undefined,
						),
					)
					.all()

				for (const { id } of rows) {
					revokeFamily(tx, id, at)
				}
			},
			{ behavior: 'immediate' },
		)
	}

	/**
	 * Refuses the session's access tokens from now on, for a revocation another process (the engine)
	 * already wrote to the database.
	 */
	function rememberRevoked(sessionId: string, at: number): void {
		revoked.add(sessionId, at)
	}

	return {
		signAccess,
		verifyAccess,
		createSession,
		rotate,
		revokeSession,
		revokeOwnSession,
		revokeAllSessions,
		listSessions,
		rememberRevoked,
	}
}

export type TokenService = ReturnType<typeof createTokenService>
