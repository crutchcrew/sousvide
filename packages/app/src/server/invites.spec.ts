import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { INVITATION_ALPHABET, parseInvitation } from '../lib/invitation-code'
import { invitesTable } from './db/schema/users'
import {
	createInvite,
	deriveInviteKeys,
	generateInviteCode,
	inviteHashes,
	InviteLimitError,
	isInviteRedeemable,
	legacyInviteHash,
	redeemableInviteHashes,
	redeemInvite,
	type InviteKeys,
} from './invites'

const secretA = 'a'.repeat(32)

const secretB = 'b'.repeat(32)

const legacyToken = 'AbCdEfGhIjKlMnOpQrSt-_'

type TestDb = ReturnType<typeof createTestDb>['db']

function hashesOf(input: string, keys: InviteKeys): string[] {
	const invitation = parseInvitation(input)

	if (invitation === null) {
		throw new Error(`${input} is not an invitation`)
	}

	return inviteHashes(invitation, keys)
}

/* Redemption records who used the invite, which must be a real user. */
async function createUser(db: TestDb): Promise<string> {
	const { id } = await userRowFactory.transient({ db }).create()

	return id
}

function expire(db: TestDb, hash: string): void {
	db.update(invitesTable)
		.set({ expiresAt: new Date(Date.now() - 1000) })
		.where(eq(invitesTable.codeHash, hash))
		.run()
}

describe('invites', () => {
	describe('generateInviteCode', () => {
		it('draws six letters from the 24-letter alphabet', () => {
			const code = generateInviteCode()

			expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/u)
			expect(INVITATION_ALPHABET).not.toContain('I')
			expect(INVITATION_ALPHABET).not.toContain('O')
		})

		it('skips bytes from 240 up, which a modulo would fold unevenly onto the first letters', () => {
			const queue = [255, 250, 240, 0, 1, 2, 3, 4, 5]

			expect(generateInviteCode((length) => Uint8Array.from(queue.splice(0, length)))).toBe(
				'ABCDEF',
			)
		})

		it('maps the accepted bytes evenly onto the letters', () => {
			const counts = new Map<string, number>()

			for (let byte = 0; byte < 240; byte += 1) {
				const bytes = Uint8Array.from([byte, 0, 0, 0, 0, 0])
				const [first] = generateInviteCode(() => bytes)
				counts.set(first, (counts.get(first) ?? 0) + 1)
			}

			expect([...counts.values()]).toEqual(Array.from({ length: 24 }, () => 10))
		})
	})

	describe('the ambiguous letters', () => {
		it('are never issued, but a code that has them is read as six letters and then not found', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])

			for (let index = 0; index < 200; index += 1) {
				expect(generateInviteCode()).not.toMatch(/[IO]/u)
			}

			// Input parsing is generous on purpose: lookup, not the parser, rejects what was never issued.
			expect(parseInvitation('ABCDIO')).toEqual({ kind: 'short', code: 'ABCDIO' })
			expect(isInviteRedeemable(hashesOf('ABCDIO', keys), db)).toBe(false)
		})
	})

	describe('createInvite', () => {
		it('stores only a keyed hash that expires in 72 hours, never the code or its plain SHA-256', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const before = Date.now()
			const code = await createInvite(null, { database: db, keys })
			const [row] = db.select().from(invitesTable).all()

			expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/u)
			expect(row.codeHash).toBe(hashesOf(code, keys)[0])
			expect(row.codeHash).not.toBe(legacyInviteHash(code))
			expect(JSON.stringify(row)).not.toContain(code)
			expect(row.expiresAt.getTime() - before).toBeWithin(72 * 3_600_000, 72 * 3_600_000 + 5000)
			expect(row.usedAt).toBeNull()
		})

		it('keys the hash by secret, and any configured secret finds the invite', async () => {
			const { db } = createTestDb()

			const [keyA, keyB] = await Promise.all([
				deriveInviteKeys([secretA]),
				deriveInviteKeys([secretB]),
			])

			const code = await createInvite(null, { database: db, keys: keyA })

			expect(hashesOf(code, keyA)).not.toEqual(hashesOf(code, keyB))
			expect(isInviteRedeemable(hashesOf(code, keyB), db)).toBe(false)

			// After rotating to B, with A kept as the older secret, the invite still works.
			const rotated = await deriveInviteKeys([secretB, secretA])
			const userId = await createUser(db)

			expect(isInviteRedeemable(hashesOf(code, rotated), db)).toBe(true)
			expect(redeemInvite(hashesOf(code, rotated), userId, db)).toBe(true)
		})

		it('refuses a 21st active invite, and used or expired ones do not count', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const userId = await createUser(db)
			const codes: string[] = []

			for (let index = 0; index < 20; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				codes.push(await createInvite(null, { database: db, keys }))
			}

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(createInvite(null, { database: db, keys })).rejects.toThrow(InviteLimitError)

			expect(redeemInvite(hashesOf(codes[0], keys), userId, db)).toBe(true)
			expire(db, hashesOf(codes[1], keys)[0])

			await createInvite(null, { database: db, keys })
			await createInvite(null, { database: db, keys })
			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(createInvite(null, { database: db, keys })).rejects.toThrow(InviteLimitError)
		})

		/*
		 * The store is synchronous, so creators started together still run one after another here;
		 * what this holds is that each one counts and inserts in a single transaction, so the cap
		 * is kept whichever way they interleave.
		 */
		it('gives the last free slot to exactly one of several creators started together', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])

			for (let index = 0; index < 19; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await createInvite(null, { database: db, keys })
			}

			const creators = Array.from({ length: 4 }, async () => {
				const code = await createInvite(null, { database: db, keys })

				return code
			})

			const results = await Promise.allSettled(creators)

			expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
			expect(db.select().from(invitesTable).all()).toHaveLength(20)
		})

		it('draws a new code when one collides with an existing row, and gives up after a few tries', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const first = await createInvite(null, { database: db, keys, generateCode: () => 'AAAAAA' })
			const queue = ['AAAAAA', 'AAAAAA', 'BBBBBB']

			const second = await createInvite(null, {
				database: db,
				keys,
				generateCode: () => queue.shift() ?? 'CCCCCC',
			})

			expect([first, second]).toEqual(['AAAAAA', 'BBBBBB'])

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(
				createInvite(null, { database: db, keys, generateCode: () => 'AAAAAA' }),
			).rejects.toThrow('Could not find an unused invite code')
			expect(db.select().from(invitesTable).all()).toHaveLength(2)
		})
	})

	describe('checking', () => {
		it('only reads: a valid code stays valid however often it is checked', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const code = await createInvite(null, { database: db, keys })

			for (let attempt = 0; attempt < 3; attempt += 1) {
				expect(isInviteRedeemable(hashesOf(code, keys), db)).toBe(true)
			}

			const [row] = db.select().from(invitesTable).all()

			expect(row).toMatchObject({ usedAt: null, usedBy: null })
		})

		it('is false for unknown, used, expired and empty candidates alike', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const userId = await createUser(db)
			const used = await createInvite(null, { database: db, keys })
			const expired = await createInvite(null, { database: db, keys })
			redeemInvite(hashesOf(used, keys), userId, db)
			expire(db, hashesOf(expired, keys)[0])

			expect(isInviteRedeemable(hashesOf('QQQQQQ', keys), db)).toBe(false)
			expect(isInviteRedeemable(hashesOf(used, keys), db)).toBe(false)
			expect(isInviteRedeemable(hashesOf(expired, keys), db)).toBe(false)
			expect(isInviteRedeemable([], db)).toBe(false)
			expect(redeemInvite([], userId, db)).toBe(false)
		})

		it('needs no invite unless the instance is invite-only', async () => {
			const { db } = createTestDb()

			expect(await redeemableInviteHashes('open', '', db)).toEqual([])
			expect(await redeemableInviteHashes('first', 'whatever', db)).toEqual([])
		})
	})

	describe('legacy rows', () => {
		it('stay redeemable by the exact token and are not matched case-insensitively', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const userId = await createUser(db)
			const expiresAt = new Date(Date.now() + 3_600_000)

			db.insert(invitesTable)
				.values({ codeHash: legacyInviteHash(legacyToken), expiresAt })
				.run()

			const exact = hashesOf(legacyToken, keys)
			const lowered = hashesOf(legacyToken.toLowerCase(), keys)
			const prefix = hashesOf(legacyToken.slice(0, 6), keys)

			expect(isInviteRedeemable(exact, db)).toBe(true)
			expect(isInviteRedeemable(lowered, db)).toBe(false)
			expect(isInviteRedeemable(prefix, db)).toBe(false)
			expect(redeemInvite(exact, userId, db)).toBe(true)
			expect(redeemInvite(exact, userId, db)).toBe(false)
		})

		it('hash to SHA-256 of the token, a value no six-letter code can have', async () => {
			const keys = await deriveInviteKeys([secretA])

			expect(hashesOf(legacyToken, keys)).toEqual([legacyInviteHash(legacyToken)])
			expect(hashesOf('ABCDEF', keys)).not.toContain(legacyInviteHash('ABCDEF'))
			expect(hashesOf('ABCDEF', keys)).toHaveLength(1)
		})
	})

	describe('redeeming', () => {
		it('succeeds once for a code, however often it is tried', async () => {
			const { db } = createTestDb()
			const keys = await deriveInviteKeys([secretA])
			const code = await createInvite(null, { database: db, keys })
			const userId = await createUser(db)

			const attempts = Array.from({ length: 5 }, () =>
				redeemInvite(hashesOf(code, keys), userId, db),
			)

			expect(attempts.filter(Boolean)).toHaveLength(1)
		})
	})
})
