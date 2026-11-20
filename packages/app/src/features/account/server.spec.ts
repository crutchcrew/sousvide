import { afterAll, describe, expect, it } from 'bun:test'

import { eq, inArray } from 'drizzle-orm'

import { userCache } from '#/server/auth/user-cache'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'

import { setPreferences, updatePreferences } from './server'

const ids: string[] = []

async function createUser() {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	ids.push(id)

	const row = await userRowFactory.transient({ db }).create({ id, username: `prefs-${id}` })

	return row
}

function stored(id: string) {
	return db.select().from(usersTable).where(eq(usersTable.id, id)).get()?.preferences
}

describe('setPreferences', () => {
	afterAll(() => {
		db.delete(usersTable).where(inArray(usersTable.id, ids)).run()
	})

	describe('with requests that loaded the user before each other saved', () => {
		it('keeps the onboarding marker and the other change, whichever save comes last', async () => {
			for (const marksFirst of [true, false]) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const row = await createUser()
				// Both requests loaded the same snapshot, before either saved.
				const themeRequest = toUser(row)
				const markerRequest = toUser(row)

				const theme = { colorScheme: 'dark', seekStep: 30 } as const
				const marker = { onboarded: true }

				if (marksFirst) {
					// oxlint-disable-next-line eslint/no-await-in-loop
					await setPreferences(markerRequest, marker)
					// oxlint-disable-next-line eslint/no-await-in-loop
					await setPreferences(themeRequest, theme)
				} else {
					// oxlint-disable-next-line eslint/no-await-in-loop
					await setPreferences(themeRequest, theme)
					// oxlint-disable-next-line eslint/no-await-in-loop
					await setPreferences(markerRequest, marker)
				}

				expect(stored(row.id)).toMatchObject({ onboarded: true, colorScheme: 'dark', seekStep: 30 })
			}
		})

		it('returns what is now stored, not the request’s older view of it', async () => {
			const row = await createUser()
			const older = toUser(row)
			await setPreferences(toUser(row), { quality: '720p' })
			const result = await setPreferences(older, { recommendLive: true })

			expect(result).toMatchObject({ quality: '720p', recommendLive: true })
			expect(stored(row.id)).toMatchObject({ quality: '720p', recommendLive: true })
		})

		it('builds SponsorBlock categories on the stored ones when given a function', async () => {
			const row = await createUser()
			const older = toUser(row)
			const skipped = { segment: true, button: false }

			await updatePreferences(toUser(row), (current) => ({
				sponsorblockCategories: { ...current.sponsorblockCategories, intro: skipped },
			}))

			await updatePreferences(older, (current) => ({
				sponsorblockCategories: { ...current.sponsorblockCategories, outro: skipped },
			}))

			expect(stored(row.id)?.sponsorblockCategories).toMatchObject({
				intro: skipped,
				outro: skipped,
			})
		})
	})

	describe('storing', () => {
		it('ignores keys that are not preferences and invalidates the cached user', async () => {
			const row = await createUser()
			const user = toUser(row)
			userCache.set(user.id, user)

			// A flat form helper key, which must not be stored.
			const posted = { sponsorblock_intro: 'skip', autoplay: true }
			await setPreferences(user, posted)

			expect(stored(row.id)).toMatchObject({ autoplay: true })
			expect(stored(row.id)).not.toHaveProperty('sponsorblock_intro')
			expect(userCache.get(user.id)).toBeNull()
		})

		it('fills keys added since an older blob was saved', async () => {
			const row = await createUser()
			Reflect.deleteProperty(row.preferences, 'watchHistory')
			db.update(usersTable)
				.set({ preferences: row.preferences })
				.where(eq(usersTable.id, row.id))
				.run()

			await setPreferences(toUser(row), { autoplay: true })

			expect(stored(row.id)).toMatchObject({ autoplay: true, watchHistory: true })
		})
	})
})
