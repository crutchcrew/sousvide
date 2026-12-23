import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'

import { submitPlayerForm } from './_player-form'

function post(fields: [string, string][]) {
	return new Request('http://localhost/account/player', {
		method: 'POST',
		body: new URLSearchParams(fields),
	})
}

function storedPreferences(userId: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, userId)).get()?.preferences
}

describe('submitPlayerForm', () => {
	/* What the page posts without script: a hidden 'false' before each checked box's 'true'. */
	const playerFields: [string, string][] = [
		['playbackDiagnostics', 'false'],
		['playbackDiagnostics', 'true'],
		['quality', '1080p'],
		['cellularQuality', '480p'],
		['seekStep', '30'],
		['minimumQuality', '360p'],
		['keyboardShortcuts', 'false'],
		['showDislikes', 'false'],
		['sponsorblock', 'false'],
		['sponsorblock', 'true'],
		['sponsorblock_intro_segment', 'false'],
		['sponsorblock_intro_button', 'false'],
		['sponsorblock_intro_button', 'true'],
		['dearrowTitles', 'false'],
		['dearrowCasual', 'false'],
		['dearrowCasual', 'true'],
	]

	let aliceRow: typeof usersTable.$inferSelect

	beforeEach(async () => {
		aliceRow = await userRowFactory
			.transient({ db })
			.create({ preferences: { dearrowThumbnails: false } })
	})

	// The specs share the checkout's database file, so a row left behind fails the next run.
	afterEach(() => {
		db.delete(usersTable).where(eq(usersTable.id, aliceRow.id)).run()
	})

	describe('with the fields the page posts', () => {
		it('saves the last value of each field and redirects to the tab with a confirmation', async () => {
			const alice = toUser(aliceRow)

			const result = await submitPlayerForm(post(playerFields), alice, cookiesStub())

			expect(result).toEqual({ redirect: '/account/player?saved=player' })
			expect(storedPreferences(alice.id)).toMatchObject({
				playbackDiagnostics: true,
				quality: '1080p',
				cellularQuality: '480p',
				seekStep: 30,
				minimumQuality: '360p',
				keyboardShortcuts: false,
				showDislikes: false,
				sponsorblock: true,
				dearrowTitles: false,
				// Not posted: the page leaves the box out when the instance has no thumbnail server.
				dearrowThumbnails: false,
				dearrowCasual: true,
				sponsorblockCategories: {
					intro: { segment: false, button: true },
					sponsor: alice.preferences.sponsorblockCategories.sponsor,
				},
			})
		})
	})

	describe('with a value the page never offers', () => {
		it('renders a 400 and saves nothing', async () => {
			const alice = toUser(aliceRow)

			const edited = playerFields.map(([name, value]): [string, string] =>
				name === 'seekStep' ? [name, '7'] : [name, value],
			)

			const result = await submitPlayerForm(post(edited), alice, cookiesStub())

			expect(result).toMatchObject({ render: { status: 400, intent: null } })
			expect(storedPreferences(alice.id)).toEqual(aliceRow.preferences)
		})
	})

	describe('with a body over the cap', () => {
		it('renders a 413 and saves nothing', async () => {
			const alice = toUser(aliceRow)

			const result = await submitPlayerForm(
				post([...playerFields, ['padding', 'x'.repeat(8 * 1024)]]),
				alice,
				cookiesStub(),
			)

			expect(result).toMatchObject({ render: { status: 413, intent: null } })
			expect(storedPreferences(alice.id)).toEqual(aliceRow.preferences)
		})
	})
})
