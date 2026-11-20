import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { eq } from 'drizzle-orm'

import * as feed from '#/features/feed/server/feed'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { cookiesStub } from '#tests/setup/astro'

import { savePreferences } from './_save-preferences'

function storedPreferences(userId: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, userId)).get()?.preferences
}

describe('savePreferences', () => {
	let invalidate = spyOn(feed, 'invalidateRecommendationPool')
	let aliceRow: typeof usersTable.$inferSelect

	beforeEach(async () => {
		invalidate = spyOn(feed, 'invalidateRecommendationPool').mockReturnValue()
		aliceRow = await userRowFactory.transient({ db }).create()
	})

	// The specs share the checkout's database file, so a row left behind fails the next run.
	afterEach(() => {
		invalidate.mockRestore()
		db.delete(usersTable).where(eq(usersTable.id, aliceRow.id)).run()
	})

	describe('with player fields and flat SponsorBlock fields', () => {
		it('stores the fields and folds the flat ones into their categories, keeping the rest', async () => {
			const alice = toUser(aliceRow)

			const saved = await savePreferences(
				alice,
				{ seekStep: 30, quality: '1080p', sponsorblock_sponsor_button: false },
				null,
			)

			expect(storedPreferences(alice.id)).toEqual(saved)
			expect(saved).toMatchObject({
				seekStep: 30,
				quality: '1080p',
				sponsorblockCategories: {
					sponsor: {
						segment: alice.preferences.sponsorblockCategories.sponsor.segment,
						button: false,
					},
					intro: alice.preferences.sponsorblockCategories.intro,
				},
			})
			expect(saved).not.toHaveProperty('sponsorblock_sponsor_button')
		})
	})

	describe('with a color scheme', () => {
		it('refreshes the scheme cookie for a cookie caller', async () => {
			const cookies = cookiesStub()

			await savePreferences(toUser(aliceRow), { colorScheme: 'dark' }, cookies)

			expect([...cookies.headers()].map((header) => header.split(';')[0])).toEqual([
				'sousvide:scheme=dark',
			])
		})

		it('stores the scheme without a cookie for a bearer caller', async () => {
			const saved = await savePreferences(toUser(aliceRow), { colorScheme: 'dark' }, null)

			expect(saved.colorScheme).toBe('dark')
		})
	})

	describe('with hideAiChannels', () => {
		it('rebuilds the recommendation pool', async () => {
			await savePreferences(toUser(aliceRow), { hideAiChannels: false }, null)

			expect(invalidate).toHaveBeenCalledWith(aliceRow.id)
		})

		it('leaves the pool alone for other fields', async () => {
			await savePreferences(toUser(aliceRow), { seekStep: 15 }, null)

			expect(invalidate).not.toHaveBeenCalled()
		})
	})
})
