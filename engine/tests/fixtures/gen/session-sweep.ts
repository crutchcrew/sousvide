/*
 * `session-sweep.json`: rows of `sessions`, `refresh_tokens` and `api_tokens` around every boundary
 * the session-sweep job checks, and what the app's own `sweepSessions` and `sweepApiTokens` left of
 * them at `START`. `engine/src/jobs/session_sweep.rs` must delete exactly the same rows.
 */
import type { Database } from 'bun:sqlite'

import { createTestDb } from '#tests/setup/db'

import { sweepApiTokens } from '../../../../packages/app/src/server/auth/invidious/api-tokens'
import { sweepSessions } from '../../../../packages/app/src/server/auth/tokens'
import { GENERATED_BY, START, writeFixture } from './common'

const DAY = 86_400_000

/** `REVOKED_WINDOW_MS`: the access token's lifetime plus the clock tolerance. */
const REVOKED_WINDOW = (10 * 60 + 30) * 1000

interface SessionRow {
	id: string
	client: string
	expiresAt: number
	createdAt: number
	lastUsedAt: number | null
	revokedAt: number | null
}

interface ApiTokenRow {
	id: string
	createdAt: number
	lastUsedAt: number
	expiresAt: number | null
	revokedAt: number | null
}

const live = { expiresAt: START + DAY, createdAt: START - DAY, lastUsedAt: null, revokedAt: null }

const sessions: SessionRow[] = [
	{ id: 'live-web', client: 'web', ...live },
	{ id: 'expired', client: 'web', ...live, expiresAt: START - 1 },
	{ id: 'expires-now', client: 'web', ...live, expiresAt: START },
	{ id: 'web-idle', client: 'web', ...live, lastUsedAt: START - 30 * DAY - 1 },
	{ id: 'web-idle-edge', client: 'web', ...live, lastUsedAt: START - 30 * DAY },
	{ id: 'web-never-used-old', client: 'web', ...live, createdAt: START - 31 * DAY },
	{ id: 'web-never-used-edge', client: 'web', ...live, createdAt: START - 30 * DAY },
	{
		id: 'web-used-recently-created-long-ago',
		client: 'web',
		...live,
		createdAt: START - 60 * DAY,
		lastUsedAt: START - DAY,
	},
	{ id: 'ios-idle-31-days', client: 'ios', ...live, lastUsedAt: START - 31 * DAY },
	{ id: 'ios-idle', client: 'ios', ...live, lastUsedAt: START - 90 * DAY - 1 },
	{ id: 'ios-idle-edge', client: 'ios', ...live, lastUsedAt: START - 90 * DAY },
	{ id: 'tvos-idle', client: 'tvos', ...live, createdAt: START - 91 * DAY },
	{ id: 'tvos-idle-31-days', client: 'tvos', ...live, lastUsedAt: START - 31 * DAY },
	// A client the app doesn't know has no idle limit
	{ id: 'other-client-idle', client: 'watchos', ...live, lastUsedAt: START - 400 * DAY },
	{ id: 'revoked-long-ago', client: 'web', ...live, revokedAt: START - REVOKED_WINDOW - 1 },
	{ id: 'revoked-edge', client: 'web', ...live, revokedAt: START - REVOKED_WINDOW },
	{ id: 'revoked-just-now', client: 'web', ...live, revokedAt: START - 1000 },
]

const apiTokens: ApiTokenRow[] = [
	{ id: 'token-live', createdAt: START - DAY, lastUsedAt: START, expiresAt: null, revokedAt: null },
	{
		id: 'token-idle',
		createdAt: START - 400 * DAY,
		lastUsedAt: START - 180 * DAY - 1,
		expiresAt: null,
		revokedAt: null,
	},
	{
		id: 'token-idle-edge',
		createdAt: START - 400 * DAY,
		lastUsedAt: START - 180 * DAY,
		expiresAt: null,
		revokedAt: null,
	},
	{
		id: 'token-expired',
		createdAt: START,
		lastUsedAt: START,
		expiresAt: START - 1,
		revokedAt: null,
	},
	{
		id: 'token-expires-now',
		createdAt: START,
		lastUsedAt: START,
		expiresAt: START,
		revokedAt: null,
	},
	{
		id: 'token-revoked',
		createdAt: START,
		lastUsedAt: START,
		expiresAt: START + DAY,
		revokedAt: START - DAY - 1,
	},
	{
		id: 'token-revoked-edge',
		createdAt: START,
		lastUsedAt: START,
		expiresAt: null,
		revokedAt: START - DAY,
	},
]

/** A column of every row of a table, sorted. */
function ids(sqlite: Database, table: string, column: string): string[] {
	return sqlite
		.query<Record<string, string>, []>(`SELECT ${column} FROM ${table} ORDER BY ${column}`)
		.all()
		.map((row) => row[column])
}

export async function sessionSweepFixtures(): Promise<void> {
	const { sqlite, db } = createTestDb()

	sqlite.run(
		"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'sweeper', 'x', 0, 0), ('u2', 'other', 'x', 0, 0)",
	)

	for (const row of sessions) {
		sqlite
			.query(
				`INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, revokedAt, client)
				VALUES (?, 'u1', ?, ?, ?, ?, ?)`,
			)
			.run(row.id, row.expiresAt, row.createdAt, row.lastUsedAt, row.revokedAt, row.client)
		// Each session's refresh token goes with it (ON DELETE CASCADE)
		sqlite
			.query('INSERT INTO refresh_tokens (hash, sessionId, createdAt) VALUES (?, ?, ?)')
			.run(`refresh-${row.id}`, row.id, row.createdAt)
	}

	for (const [index, row] of apiTokens.entries()) {
		sqlite
			.query(
				`INSERT INTO api_tokens (id, userId, hash, scopes, label, createdAt, lastUsedAt, expiresAt, revokedAt)
				VALUES (?, ?, ?, '[]', 'label', ?, ?, ?, ?)`,
			)
			.run(
				row.id,
				index % 2 === 0 ? 'u1' : 'u2',
				`hash-${row.id}`,
				row.createdAt,
				row.lastUsedAt,
				row.expiresAt,
				row.revokedAt,
			)
	}

	const sessionsRemoved = sweepSessions(db, START)
	const apiTokensRemoved = sweepApiTokens(db, START)

	await writeFixture(
		'session-sweep',
		JSON.stringify({
			generatedBy: GENERATED_BY,
			now: START,
			sessions,
			apiTokens,
			expected: {
				sessionsRemoved,
				apiTokensRemoved,
				sessions: ids(sqlite, 'sessions', 'id'),
				refreshTokens: ids(sqlite, 'refresh_tokens', 'hash'),
				apiTokens: ids(sqlite, 'api_tokens', 'id'),
			},
		}),
	)

	sqlite.close()
}
