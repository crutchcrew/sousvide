import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test'

import { channelFactory } from '#tests/factories/channel'
import { subscriptionFactory } from '#tests/factories/subscription'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'
import { fakePasswordHashing } from '#tests/setup/password'

import { register } from './auth'
import { createInvite } from './invites'
import { getSubscriptionList, normalizeDisplayName } from './user'

const { db: subscriptionDb } = createTestDb()

describe('user', () => {
	/* These tests are not about password hashing; real argon2id on every call would dominate their runtime. */
	let restorePasswordHashing: () => void

	beforeAll(() => {
		restorePasswordHashing = fakePasswordHashing()
	})

	afterAll(() => {
		restorePasswordHashing()
	})

	it('subscription navigation reads 48-hour-old metadata without fetching', async () => {
		const user = await userRowFactory.transient({ db: subscriptionDb }).create()

		const channel = await channelFactory.transient({ db: subscriptionDb }).create({
			title: 'Stored channel',
			handle: 'stored',
			avatarUrl: 'https://yt3.ggpht.com/stored.jpg',
			refreshedAt: new Date(Date.now() - 48 * 60 * 60_000),
		})

		const stub = await channelFactory
			.transient({ db: subscriptionDb })
			.create({ title: 'Subscription title' })

		const channelSubscription = await subscriptionFactory
			.transient({ db: subscriptionDb })
			.create({ userId: user.id, channelId: channel.id })

		const stubSubscription = await subscriptionFactory
			.transient({ db: subscriptionDb })
			.create({ userId: user.id, channelId: stub.id })

		const fetchInfo = mock().mockRejectedValue(new Error('Unexpected metadata fetch'))

		expect(await getSubscriptionList(user, subscriptionDb, fetchInfo)).toEqual([
			{
				channelId: channel.id,
				displayName: channel.title,
				handle: channel.handle,
				avatarUrl: channel.avatarUrl,
				subscribedAt: channelSubscription.createdAt,
			},
			{
				channelId: stub.id,
				displayName: stub.title,
				handle: null,
				avatarUrl: null,
				subscribedAt: stubSubscription.createdAt,
			},
		])
		expect(fetchInfo).not.toHaveBeenCalled()
	})

	describe('register', () => {
		const plainPassword = 'correct horse battery'

		it('the first account becomes admin without an invite, even when two register at once', async () => {
			const { db } = createTestDb()
			const options = { mode: 'invite', database: db } as const

			const [a, b] = await Promise.all([
				register('first_a', plainPassword, options),
				register('first_b', plainPassword, options),
			])

			const results = [a, b]
			// Whichever password hash finishes first wins; exactly one becomes admin.
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			const created = results.filter((result) => typeof result === 'object')
			expect(created).toHaveLength(1)
			expect(created[0]).toMatchObject({ role: 'admin' })
			expect(['first_a', 'first_b']).toContain(created[0]?.username)
			expect(results).toContain('INVITE_INVALID')
		})

		it('an invite works once, even for concurrent registrations', async () => {
			const { db } = createTestDb()
			const options = { mode: 'invite', database: db } as const
			await register('admin_user', plainPassword, options)
			const code = await createInvite(null, { database: db })

			const results = await Promise.all([
				register('guest_a', plainPassword, { ...options, inviteCode: code }),
				register('guest_b', plainPassword, { ...options, inviteCode: code }),
			])

			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			expect(results.filter((result) => typeof result === 'object')).toMatchObject([
				{ role: 'user' },
			])
			expect(results).toContain('INVITE_INVALID')
			expect(await register('guest_c', plainPassword, { ...options, inviteCode: code })).toBe(
				'INVITE_INVALID',
			)
			expect(await register('guest_d', plainPassword, options)).toBe('INVITE_INVALID')
		})

		it('answers a bad invite before telling whether the username or email is taken', async () => {
			const { db } = createTestDb()
			const options = { mode: 'invite', database: db } as const
			await register('taken_name', plainPassword, { ...options, email: 'taken@example.com' })

			expect(
				await register('taken_name', plainPassword, { ...options, inviteCode: 'ABCDEF' }),
			).toBe('INVITE_INVALID')
			expect(
				await register('fresh_name', plainPassword, {
					...options,
					email: 'taken@example.com',
					inviteCode: 'ABCDEF',
				}),
			).toBe('INVITE_INVALID')
			expect(await register('x', 'short', { ...options, inviteCode: 'ABCDEF' })).toBe(
				'INVITE_INVALID',
			)
		})

		it('rejects a repeat password that differs, and still accepts callers that send none', async () => {
			const { db } = createTestDb()
			const options = { mode: 'open', database: db } as const

			expect(
				await register('repeat_one', plainPassword, {
					...options,
					repeatPassword: 'other horse battery',
				}),
			).toBe('PASSWORDS_DO_NOT_MATCH')
			expect(
				await register('repeat_one', plainPassword, { ...options, repeatPassword: plainPassword }),
			).toMatchObject({ username: 'repeat_one' })
			expect(await register('repeat_two', plainPassword, options)).toMatchObject({
				username: 'repeat_two',
			})
		})

		it('closed refuses everyone but the first account; open needs no invite', async () => {
			const { db } = createTestDb()
			expect(
				await register('owner_one', plainPassword, { mode: 'closed', database: db }),
			).toMatchObject({
				role: 'admin',
			})
			expect(await register('guest_a', plainPassword, { mode: 'closed', database: db })).toBe(
				'REGISTRATION_CLOSED',
			)
			expect(
				await register('guest_b', plainPassword, { mode: 'open', database: db }),
			).toMatchObject({
				role: 'user',
			})
		})
	})

	describe('normalizeDisplayName', () => {
		it('normalizes Unicode, trims and collapses whitespace', () => {
			expect(normalizeDisplayName('Zoë  Smith ')).toBe('Zoë Smith')
			expect(normalizeDisplayName('Jose\u0301')).toBe('José')
		})

		it('rejects empty, too long, control and bidirectional override characters', () => {
			expect(normalizeDisplayName('   ')).toBeNull()
			expect(normalizeDisplayName('a'.repeat(51))).toBeNull()
			expect(normalizeDisplayName('hello\u202Etxt')).toBeNull()
			expect(normalizeDisplayName('hello\nthere')).toBeNull()
		})
	})
})
