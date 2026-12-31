import { expect, test } from '@playwright/test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { playBlack } from './setup/black-stream'
import { openE2eDb, ownAddress, signUp, subscribeTo } from './setup/helpers'
import { startSleepTimerInstance } from './setup/sleep-timer'
import { FIRST_VIDEO, PLAYLIST, SECOND_VIDEO } from './setup/sleep-timer-videos'

test.describe('Queue', () => {
	test('Play and the next video pass over what cannot be watched', async ({ browser }) => {
		const instance = await startSleepTimerInstance({ mixed: true })
		const context = await browser.newContext({ baseURL: instance.baseURL })

		try {
			// The server would ask YouTube for these itself, past the preload.
			await context.route(/\/(?:img|vi|ggpht)\//u, async (route) => route.abort())
			await context.route(/^(?!http:\/\/127\.0\.0\.1:)/u, async (route) => route.abort())
			await playBlack(context, instance.baseURL)

			const page = await context.newPage()
			const queue = page.getByRole('region', { name: 'Queue' })
			const video = page.locator('video')

			await page.goto(`/playlist?list=${PLAYLIST}`)
			await page.getByRole('link', { name: 'Play', exact: true }).click()
			await expect(page).toHaveURL(new RegExp(`v=${FIRST_VIDEO}`, 'u'))
			await expect(queue).toContainText('1 of 2')
			await expect(queue.getByRole('listitem')).toHaveCount(2)

			await expect
				.poll(async () => video.evaluate((element: HTMLVideoElement) => element.currentTime))
				.toBeGreaterThan(0)
			await video.evaluate((element: HTMLVideoElement) => {
				element.currentTime = element.duration - 1
			})
			await expect(page).toHaveURL(new RegExp(`v=${SECOND_VIDEO}`, 'u'), { timeout: 40_000 })
			await expect(queue).toContainText('2 of 2')
		} finally {
			await context.close()
			await instance.stop()
		}
	})

	test("a premiere's menu does not offer Add to queue", async ({ page }) => {
		await ownAddress(page)

		const user = await signUp(page)
		// Other specs seed the factory's numbered channels into the same database.
		const channel = { transient: { channelId: () => 'UCQueueMenuE2eTest000000' } }
		const openVideo = feedCardFactory.build({ id: 'queueOpenVA' }, channel)
		const premiere = feedCardFactory.build({ id: 'queuePremVA' }, channel)
		const channelId = openVideo.channel.id ?? ''
		const now = Date.now()

		{
			using db = openE2eDb()

			subscribeTo(user.username, channelId)
			// Already refreshed, so the feed doesn't ask YouTube about it
			db.query('update channels set refreshedAt = ? where id = ?').run(now, channelId)

			for (const video of [openVideo, premiere]) {
				db.query(
					'insert into videos (id, channelId, title, duration, views, publishedAt, updatedAt, scheduledAt) values (?, ?, ?, 600, 1000, ?, ?, ?)',
				).run(
					video.id,
					channelId,
					video.title,
					now - 3_600_000,
					now,
					video === premiere ? now + 86_400_000 : null,
				)
			}
		}

		await page.route('**/_image?**', async (route) => route.abort())
		await page.goto('/feed/subscriptions')

		const add = page.getByRole('menuitem', { name: 'Add to queue' })

		async function openMenu(title: string) {
			const card = page.getByRole('article').filter({ hasText: title })

			await card.hover()
			await card.getByRole('button', { name: 'More options' }).click()
		}

		await openMenu(premiere.title)
		await expect(add).toBeDisabled()
		await page.keyboard.press('Escape')
		await openMenu(openVideo.title)
		await expect(add).toBeEnabled()
	})
})
