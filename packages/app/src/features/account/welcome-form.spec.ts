import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import type { StepId } from '#/lib/welcome-steps'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'

import { getOnboardingProgress } from './onboarding'
import { submitWelcomeStep } from './welcome-form'

/* What each step's page posts for a new account when nothing on it is touched: only ticked boxes travel. */
const SHOWN = {
	player: { quality: 'auto', seekStep: '10', sponsorblock: 'on' },
	recommendations: {
		recommendVods: 'on',
		recommendStations: 'on',
		watchHistory: 'on',
		savePlayerPosition: 'on',
	},
}

async function createUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })

	return row
}

async function post(
	row: Awaited<ReturnType<typeof createUser>>,
	step: StepId,
	fields: Record<string, string>,
) {
	const body = new FormData()

	for (const [name, value] of Object.entries(fields)) {
		body.set(name, value)
	}

	const result = await submitWelcomeStep({
		request: new Request(`http://localhost/welcome/${step}`, { method: 'POST', body }),
		user: toUser(row),
		step,
		next: '/',
	})

	return result
}

function stored(id: string) {
	return db
		.select({ preferences: usersTable.preferences })
		.from(usersTable)
		.where(eq(usersTable.id, id))
		.get()
}

describe('submitWelcomeStep', () => {
	describe.each([
		{ step: 'player', after: '/welcome/recommendations' },
		{ step: 'recommendations', after: '/welcome/done' },
	] as const)('on $step', ({ step, after }) => {
		it('records saved when the primary button is pressed on the settings shown', async () => {
			const alice = await createUser()

			const result = await post(alice, step, SHOWN[step])

			expect(result).toEqual({ redirect: after })
			expect(getOnboardingProgress(alice.id).outcomes).toEqual({ [step]: 'saved' })
		})

		it('records skipped on Skip, and leaves the posted settings unsaved', async () => {
			const alice = await createUser()

			const result = await post(alice, step, { intent: 'skip', quality: '720p' })

			expect(result).toEqual({ redirect: after })
			expect(getOnboardingProgress(alice.id).outcomes).toEqual({ [step]: 'skipped' })
			expect(stored(alice.id)?.preferences).toMatchObject({ quality: 'auto' })
		})
	})

	it('saves a changed player setting and records saved', async () => {
		const alice = await createUser()

		await post(alice, 'player', { ...SHOWN.player, quality: '720p' })

		expect(stored(alice.id)?.preferences).toMatchObject({ quality: '720p' })
		expect(getOnboardingProgress(alice.id).outcomes).toEqual({ player: 'saved' })
	})
})
