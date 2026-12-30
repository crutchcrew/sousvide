import { expect, test, type BrowserContext, type Page } from '@playwright/test'

import {
	FEED_VIDEO,
	OTHER_VIDEO,
	progressOf,
	records,
	signUp,
	startOfflineInstance,
} from './setup/private-session'
import {
	comeBack,
	indicator,
	makeStorageRefusable,
	newVisitor,
	notRecording,
	playTo,
	refuseStorage,
	startPrivate,
} from './setup/private-session-page'

test.describe('private session without tab storage', () => {
	let instance: Awaited<ReturnType<typeof startOfflineInstance>>

	let context: BrowserContext

	let page: Page

	let userId: string

	test.beforeAll(async () => {
		instance = await startOfflineInstance()
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test.beforeEach(async ({ browser }) => {
		context = await newVisitor(browser, instance.baseURL)
		page = await context.newPage()
		await makeStorageRefusable(page)
		userId = await signUp(page, instance.database)
		// The feed on screen is a recorded one, so a click on it would count.
		await expect(page.getByRole('link', { name: `Offline ${FEED_VIDEO}` })).toBeVisible()
		await expect.poll(() => records(instance.database, userId).impressions).toBeGreaterThan(0)
	})

	test.afterEach(async () => {
		await context.close()
	})

	/** Opens and plays the feed's video, then has the viewer record again and checks only that counts. */
	async function expectNothingRecorded(before: ReturnType<typeof records>): Promise<void> {
		await expect(notRecording(page)).toBeVisible()
		// It doesn't claim a session it can't know of.
		await expect(indicator(page)).toHaveCount(0)
		await page.getByRole('link', { name: `Offline ${FEED_VIDEO}` }).click()
		await playTo(page, 42)
		await expect(notRecording(page)).toBeVisible()

		// The way out is refused as well, and says so.
		const record = page.getByRole('menuitem', { name: 'Record in this tab' })

		await notRecording(page).click()
		await expect(record).toHaveAccessibleDescription(/This tab may be private.+not anonymous/u)
		await record.click()
		await expect(page.getByText(/still blocks this tab’s storage/u)).toBeVisible()
		await expect(notRecording(page)).toBeVisible()

		// Storage that works again changes nothing until the viewer asks.
		await refuseStorage(page, false)
		await playTo(page, 50)
		await expect(notRecording(page)).toBeVisible()
		await notRecording(page).click()
		await record.click()
		await expect(
			page.getByText(
				'This tab records again. This video stays unrecorded until you open it again.',
			),
		).toBeVisible()
		await expect(notRecording(page)).toHaveCount(0)

		// Whatever was under way would have arrived before a later video's position.
		await page.goto(`/watch?v=${OTHER_VIDEO}`)
		await playTo(page, 12)
		await expect.poll(() => progressOf(instance.database, userId, OTHER_VIDEO)).toBe(12)

		const after = records(instance.database, userId)

		expect(progressOf(instance.database, userId, FEED_VIDEO)).toBeUndefined()
		expect(after.tables.feed_events).toEqual(before.tables.feed_events)
		expect(after.totals).toEqual(before.totals)
	}

	test('a reload that can’t read the session it was in records nothing', async () => {
		await startPrivate(page)

		const before = records(instance.database, userId)

		await refuseStorage(page, true)
		await page.reload()
		await expectNothingRecorded(before)
	})

	test('a normal page that comes back and can’t read the tab’s session records nothing', async () => {
		const before = records(instance.database, userId)

		await refuseStorage(page, true)
		await comeBack(page)
		await expectNothingRecorded(before)
	})

	test('a private page that comes back and can’t read the tab’s session records nothing', async () => {
		await startPrivate(page)

		const before = records(instance.database, userId)

		await refuseStorage(page, true)
		await comeBack(page)
		await expectNothingRecorded(before)
	})
})
