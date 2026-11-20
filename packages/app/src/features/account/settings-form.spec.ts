import { password } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'
import sharp from 'sharp'

import { openAppSession } from '#/server/auth/session'
import { tokenService } from '#/server/auth/token-service'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { hiddenIds, setVideoHidden } from '#/server/hidden'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'
import { fakePasswordHashing } from '#tests/setup/password'

import { submitSettingsForm } from './settings-form'
import type { SettingsTab } from './tabs'

const CURRENT = 'correct horse battery'

async function createUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

	const row = await userRowFactory
		.transient({ db })
		.create({ id, username: `user-${id}`, passwordHash: await password.hash(CURRENT) })

	return row
}

function stored(id: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, id)).get()
}

interface Post {
	tab: SettingsTab
	fields: Record<string, string | File>
	sessionId?: string
}

/* The password forms count attempts per address, so each post brings its own. */
let addresses = 0

async function post(row: Awaited<ReturnType<typeof createUser>>, { tab, fields, sessionId }: Post) {
	const body = new FormData()
	addresses += 1

	for (const [name, value] of Object.entries(fields)) {
		body.set(name, value)
	}

	const cookies = cookiesStub()

	const result = await submitSettingsForm({
		request: new Request('http://localhost/account', { method: 'POST', body }),
		cookies,
		clientAddress: `198.51.100.${addresses}`,
		user: toUser(row),
		sessionId: sessionId ?? null,
		tab,
	})

	return { result, cookies: [...cookies.headers()] }
}

describe('submitSettingsForm', () => {
	let restoreHashing: () => void

	beforeAll(() => {
		restoreHashing = fakePasswordHashing()
	})

	afterAll(() => {
		restoreHashing()
	})

	describe('profile', () => {
		it('saves the name and email and redirects to the tab with the saved flag', async () => {
			const alice = await createUser()
			const email = `${alice.id}@example.com`

			const { result } = await post(alice, {
				tab: 'profile',
				fields: { intent: 'profile', displayName: ' Alice  A ', email: email.toUpperCase() },
			})

			expect(result).toEqual({ redirect: '/account?saved=profile' })
			expect(stored(alice.id)).toMatchObject({ displayName: 'Alice A', email })
		})

		it('renders the form again with what was typed for an invalid email, and saves nothing', async () => {
			const alice = await createUser()

			const { result } = await post(alice, {
				tab: 'profile',
				fields: { intent: 'profile', displayName: 'Alice', email: 'bad@-example.com' },
			})

			expect(result).toMatchObject({
				render: {
					status: 400,
					intent: 'profile',
					values: { displayName: 'Alice', email: 'bad@-example.com' },
				},
			})
			expect(stored(alice.id)?.displayName).toBe(alice.displayName)
		})
	})

	describe('password', () => {
		const fields = {
			intent: 'password',
			currentPassword: CURRENT,
			newPassword: 'a much longer passphrase 42',
			confirmPassword: 'a much longer passphrase 42',
		}

		it('changes it, keeps this session and signs the others out', async () => {
			const alice = await createUser()
			const own = await openAppSession(alice.id, null, { client: 'ios' })
			const other = await openAppSession(alice.id, null, { client: 'tvos' })
			const { result } = await post(alice, { tab: 'security', fields, sessionId: own.sessionId })
			const kept = await tokenService.rotate(own.refreshToken)
			const revoked = await tokenService.rotate(other.refreshToken)

			expect(result).toEqual({ redirect: '/account/security?saved=password' })
			expect(await password.verify(fields.newPassword, stored(alice.id)?.passwordHash ?? '')).toBe(
				true,
			)
			expect([kept.status, revoked.status]).toEqual(['rotated', 'invalid'])
		})

		it.each([
			['a confirmation that differs', { confirmPassword: 'another passphrase 42' }],
			['the wrong current password', { currentPassword: 'not the password' }],
		])('keeps the password for %s and never echoes one', async (_name, wrong) => {
			const alice = await createUser()
			const { result } = await post(alice, { tab: 'security', fields: { ...fields, ...wrong } })

			expect(result).toMatchObject({ render: { status: 400, intent: 'password', values: {} } })
			expect(JSON.stringify(result)).not.toContain('passphrase')
			expect(await password.verify(CURRENT, stored(alice.id)?.passwordHash ?? '')).toBe(true)
		})
	})

	describe('avatar', () => {
		it('stores an uploaded picture, removes it again, and refuses a post without one', async () => {
			const alice = await createUser()

			const png = await sharp({
				create: { width: 40, height: 40, channels: 3, background: '#e76f51' },
			})
				.png()
				.toBuffer()

			const picture = new File([new Uint8Array(png)], 'me.png', { type: 'image/png' })

			const uploaded = await post(alice, {
				tab: 'profile',
				fields: { intent: 'avatar', picture },
			})

			const avatarUrl = stored(alice.id)?.avatarUrl
			const removed = await post(alice, { tab: 'profile', fields: { intent: 'avatar-remove' } })
			const empty = await post(alice, { tab: 'profile', fields: { intent: 'avatar' } })

			expect(uploaded.result).toEqual({ redirect: '/account' })
			expect(avatarUrl).toStartWith(`/avatars/${alice.id}/`)
			expect(removed.result).toEqual({ redirect: '/account' })
			expect(stored(alice.id)?.avatarUrl).toBeNull()
			expect(empty.result).toMatchObject({ render: { status: 400, intent: 'avatar' } })
		})

		it('refuses a file that is not an image, and a Gravatar import without a usable email', async () => {
			const alice = await createUser()
			const script = new File(['<svg/>'], 'me.png', { type: 'image/png' })

			const notAnImage = await post(alice, {
				tab: 'profile',
				fields: { intent: 'avatar', picture: script },
			})

			const noEmail = await post(alice, {
				tab: 'profile',
				fields: { intent: 'avatar', source: 'gravatar', email: 'not an email' },
			})

			expect(notAnImage.result).toMatchObject({ render: { status: 400, intent: 'avatar' } })
			expect(noEmail.result).toMatchObject({ render: { status: 400, intent: 'avatar' } })
			expect(stored(alice.id)?.avatarUrl).toBeNull()
		})
	})

	describe('delete', () => {
		it('deletes the account, revokes its sessions, clears the cookies and redirects home', async () => {
			const alice = await createUser()
			const session = await openAppSession(alice.id, null, { client: 'ios' })

			const { result, cookies } = await post(alice, {
				tab: 'security',
				fields: { intent: 'delete', username: alice.username, password: CURRENT },
			})

			const rotated = await tokenService.rotate(session.refreshToken)

			expect(result).toEqual({ redirect: '/?accountDeleted=1' })
			expect(cookies).toHaveLength(2)
			expect(stored(alice.id)).toBeUndefined()
			expect(rotated.status).toBe('invalid')
		})

		it.each([
			['no confirmation at all', {}],
			['the wrong username', { username: 'somebody-else', password: CURRENT }],
			['the wrong password', { password: 'not the password' }],
		])('keeps the account and the session cookies for %s', async (_name, wrong) => {
			const alice = await createUser()

			const { result, cookies } = await post(alice, {
				tab: 'security',
				fields: { intent: 'delete', username: alice.username, ...wrong },
			})

			expect(result).toMatchObject({ render: { status: 400, intent: 'delete' } })
			expect(JSON.stringify(result)).not.toContain(CURRENT)
			expect(cookies).toEqual([])
			expect(stored(alice.id)).toBeDefined()
		})
	})

	describe('unhide-videos', () => {
		it('unhides every hidden video and redirects to the tab', async () => {
			const alice = await createUser()
			setVideoHidden(alice.id, 'dQw4w9WgXcQ', true)

			const { result } = await post(alice, { tab: 'hidden', fields: { intent: 'unhide-videos' } })

			expect(result).toEqual({ redirect: '/account/hidden' })
			expect(hiddenIds(alice.id).videos.size).toBe(0)
		})
	})

	describe('a post that names no form of the tab', () => {
		it.each([
			['an intent of another tab', 'hidden', { intent: 'delete' }],
			['an unknown intent', 'security', { intent: 'promote' }],
			['no intent', 'profile', {}],
			['a tab without forms', 'player', { intent: 'profile' }],
		] as const)('answers 400 and changes nothing for %s', async (_name, tab, wrong) => {
			const alice = await createUser()

			const { result } = await post(alice, {
				tab,
				fields: { username: alice.username, password: CURRENT, displayName: 'Changed', ...wrong },
			})

			expect(result).toEqual({
				render: { status: 400, intent: null, error: 'Unknown form', values: {} },
			})
			expect(stored(alice.id)).toMatchObject({ displayName: alice.displayName })
		})
	})
})
