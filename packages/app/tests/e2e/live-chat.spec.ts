import { expect, test, type Locator, type Page } from '@playwright/test'

import { playBlack } from './setup/black-stream'
import { LIVE_VIDEO, PAST_VIDEO, PLAIN_VIDEO, startChatInstance } from './setup/live-chat'
import { message, mockChat } from './setup/live-chat-route'

type Instance = Awaited<ReturnType<typeof startChatInstance>>

let instance: Instance

/** Playwright's tabs are never hidden, so the page is told that it is. */
async function setVisibility(page: Page, state: DocumentVisibilityState): Promise<void> {
	await page.evaluate((value) => {
		Object.defineProperty(document, 'visibilityState', { value, configurable: true })
		document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
	}, state)
}

/** The origins the browser asked anything of. */
function watchOrigins(page: Page): Set<string> {
	const origins = new Set<string>()

	page.on('request', (request) => {
		const { protocol, origin } = new URL(request.url())

		if (protocol.startsWith('http')) {
			origins.add(origin)
		}
	})

	return origins
}

test.describe('live chat', () => {
	test.beforeAll(async () => {
		instance = await startChatInstance()
		await expect(async () => {
			const response = await fetch(`${instance.baseURL}/signin`)

			expect(response.status).toBe(200)
		}).toPass({ timeout: 30_000 })
	})

	test.afterAll(async () => {
		await instance.stop()
	})

	test.beforeEach(async ({ context }) => {
		await playBlack(context, instance.baseURL)
	})

	test('a live stream shows its chat, adds lines on the next poll and stops while nobody sees it', async ({
		page,
	}) => {
		const origins = watchOrigins(page)

		const requests = await mockChat(page, (_, count) => ({
			items:
				count === 1
					? [
							{
								...message('Hello there'),
								author: {
									channelId: 'UCchat',
									name: '@pictured',
									avatarUrl: `${instance.baseURL}/ggpht/viewer=s48?sigh=x`,
								},
								runs: [
									{ text: 'Hello there' },
									{ text: ':wave:', emojiUrl: `${instance.baseURL}/ggpht/wave=s48?sigh=x` },
								],
							},
							{ ...message('Take my money'), amount: '$10.00' },
							message('Rude words'),
						]
					: [
							{ kind: 'removal', messageId: 'Rude words', channelId: null, offsetMs: null },
							message('Hello there'),
							message(`Line of poll ${count}`),
						],
			nextCursor: `page-${count + 1}`,
			waitMs: 1000,
		}))

		await page.goto(`${instance.baseURL}/watch?v=${LIVE_VIDEO}`)

		const log = page.getByRole('log', { name: 'Live chat' })

		await expect(log.getByRole('listitem').filter({ hasText: 'Hello there' })).toHaveCount(1)
		await expect(log.getByRole('img', { name: ':wave:' })).toBeAttached()
		await expect(log.getByText('$10.00')).toBeVisible()
		await expect(page.getByText('Comments aren’t shown during a live stream.')).toHaveCount(0)

		await expect(log.getByText('Line of poll 2')).toBeVisible()
		await expect(log.getByText('Rude words')).toHaveCount(0)
		await expect(log.getByRole('listitem').filter({ hasText: 'Hello there' })).toHaveCount(1)
		expect(requests.slice(1, 2)).toEqual([{ cursor: 'page-2', t: null }])

		const fold = page.getByRole('button', { name: 'Live chat' })

		/** Fails if the chat is asked for within two of the waits above. */
		async function expectQuiet() {
			const asked = requests.length

			// oxlint-disable-next-line playwright/no-wait-for-timeout -- Nothing happens, and that is the point.
			await page.waitForTimeout(2500)
			expect(requests).toHaveLength(asked)
		}

		await fold.click()
		await expect(log).toBeHidden()
		await expectQuiet()
		await fold.click()
		await expect(log.getByText(`Line of poll ${requests.length + 1}`)).toBeVisible()

		await setVisibility(page, 'hidden')
		await expectQuiet()
		await setVisibility(page, 'visible')
		await expect(log.getByText(`Line of poll ${requests.length + 1}`)).toBeVisible()

		await page.getByRole('link', { name: 'Home' }).click()
		await expect(log).toHaveCount(0)
		await expectQuiet()
		expect([...origins]).toEqual([instance.baseURL])
	})

	test('the newest line stays in sight until the viewer scrolls up', async ({ page }) => {
		await mockChat(page, (_, count) => ({
			items:
				count === 1
					? Array.from({ length: 60 }, (__, index) => message(`Early line ${index}`))
					: [message(`Line of poll ${count}`)],
			nextCursor: 'next',
			waitMs: 1000,
		}))

		await page.goto(`${instance.baseURL}/watch?v=${LIVE_VIDEO}`)

		const log = page.getByRole('log', { name: 'Live chat' })

		await log.scrollIntoViewIfNeeded()
		await expect(log.getByText('Line of poll 2')).toBeInViewport()

		await log.hover()
		await page.mouse.wheel(0, -1500)

		const latest = page.getByRole('button', { name: 'Show the latest messages' })

		await expect(latest).toBeVisible()
		await expect(log.getByText('Line of poll 4')).toBeAttached()
		await expect(log.getByText('Line of poll 4')).not.toBeInViewport()
		await latest.click()
		await expect(log.getByRole('listitem').last()).toBeInViewport()
		await expect(latest).toBeHidden()

		/** Presses again while the log hasn't moved: Chromium drops a key that comes as a scroll ends. */
		async function scrollWith(key: string, shown: Locator) {
			await expect(async () => {
				await log.press(key)
				await expect(shown).toBeInViewport({ timeout: 1000 })
			}).toPass()
		}

		await scrollWith('ArrowUp', latest)
		await scrollWith('Home', log.getByText('Early line 0'))
		await scrollWith('End', log.getByRole('listitem').last())
	})

	test('a message deleted while the viewer was away is gone when the chat opens anew', async ({
		page,
	}) => {
		await page.clock.install()

		const requests = await mockChat(page, (_, count) => ({
			items: count === 1 ? [message('Rude words'), message('Kind words')] : [message('Kind words')],
			nextCursor: 'next',
			waitMs: 20_000,
		}))

		await page.goto(`${instance.baseURL}/watch?v=${LIVE_VIDEO}`)

		const log = page.getByRole('log', { name: 'Live chat' })

		await expect(log.getByText('Rude words')).toBeAttached()
		await setVisibility(page, 'hidden')
		await page.clock.fastForward(61_000)
		await setVisibility(page, 'visible')
		await expect(log.getByText('Rude words')).toHaveCount(0)
		await expect(log.getByText('Kind words')).toBeAttached()
		expect(requests[1]?.cursor).toBe(requests[0]?.cursor)
	})

	test('a past stream shows lines as playback reaches them, and reloads after seeking back', async ({
		page,
	}) => {
		const origins = watchOrigins(page)

		/* A line every two seconds from the asked time, and one far ahead that must stay hidden. */
		const requests = await mockChat(page, ({ t }) => {
			const from = Math.ceil((t ?? 0) / 2000) * 2

			return {
				items: [0, 2, 4, 400].map((after) =>
					message(`Sent at ${from + after} s`, (from + after) * 1000),
				),
				nextCursor: null,
				waitMs: 5000,
			}
		})

		await page.goto(`${instance.baseURL}/watch?v=${PAST_VIDEO}&t=100`)

		const log = page.getByRole('log', { name: 'Chat replay' })
		const video = page.locator('video')

		await expect(log.getByText('Sent at 104 s')).toBeVisible()
		expect(
			await video.evaluate((element: HTMLVideoElement) => element.currentTime),
		).toBeGreaterThan(104)
		expect(requests).toHaveLength(1)
		expect(requests[0]?.t).toBeGreaterThanOrEqual(100_000)

		const { cursor } = requests[0] ?? {}

		await video.evaluate((element: HTMLVideoElement) => {
			element.currentTime = 20
		})
		await expect(log.getByText('Sent at 24 s')).toBeVisible()
		await expect(log.getByText('Sent at 104 s')).toHaveCount(0)
		await expect(log.getByText(/Sent at 4\d\d s/u)).toHaveCount(0)
		expect(requests).toHaveLength(2)
		expect(requests[1]?.cursor).toBe(cursor)
		expect(requests[1]?.t).toBeLessThan(24_000)

		await video.evaluate((element: HTMLVideoElement) => {
			element.pause()
			element.currentTime = 300
		})
		await expect(log.getByRole('listitem')).toHaveCount(0)
		expect(requests).toHaveLength(2)
		await expect(page.getByRole('heading', { name: 'Comments', exact: true })).toBeAttached()
		expect([...origins]).toEqual([instance.baseURL])
	})

	test('the button to the latest messages goes once there is nothing to scroll to', async ({
		page,
	}) => {
		/* Enough lines to scroll at the start of the video, and later on only one. */
		await mockChat(page, ({ t }) => ({
			items:
				(t ?? 0) < 60_000
					? Array.from({ length: 60 }, (_, index) => message(`Early line ${index}`, 0))
					: [message('Late line', t)],
			nextCursor: null,
			waitMs: 5000,
		}))

		await page.goto(`${instance.baseURL}/watch?v=${PAST_VIDEO}&t=10`)

		const log = page.getByRole('log', { name: 'Chat replay' })
		const latest = page.getByRole('button', { name: 'Show the latest messages' })

		await log.scrollIntoViewIfNeeded()
		await expect(log.getByText('Early line 59')).toBeInViewport()

		await expect(async () => {
			await log.press('Home')
			await expect(latest).toBeVisible({ timeout: 1000 })
		}).toPass()
		await expect(log.getByText('Early line 0')).toBeInViewport()

		await page.locator('video').evaluate((element: HTMLVideoElement) => {
			element.currentTime = 200
		})
		await expect(log.getByText('Late line')).toBeVisible()
		await expect(latest).toBeHidden()
	})

	test('a regular video has no chat', async ({ page }) => {
		const requests = await mockChat(page, () => ({ items: [], nextCursor: null, waitMs: 5000 }))

		await page.goto(`${instance.baseURL}/watch?v=${PLAIN_VIDEO}`)

		await expect(page.getByRole('heading', { name: 'Comments', exact: true })).toBeAttached()
		await expect(page.getByRole('heading', { name: /^(?:Live chat|Chat replay)$/u })).toHaveCount(0)
		expect(requests).toEqual([])
	})
})
