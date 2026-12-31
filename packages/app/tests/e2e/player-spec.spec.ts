import { expect, test } from '@playwright/test'
import { type } from 'arktype'

import { playBlack } from './setup/black-stream'
import { MARKUP_VIDEO, startChatInstance } from './setup/live-chat'

const ticketed = type({ ticket: 'string' })

let instance: Awaited<ReturnType<typeof startChatInstance>>

test.describe('player spec', () => {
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

	test('the watch page renders the spec as data, with a ticket the API takes', async ({
		page,
		context,
	}) => {
		await playBlack(context, instance.baseURL)
		await page.goto(`${instance.baseURL}/watch?v=${MARKUP_VIDEO}&t=5`)
		await expect(page.locator('video')).toBeVisible()

		const spec = ticketed.assert(
			JSON.parse((await page.locator('script[data-player-spec]').textContent()) ?? ''),
		)

		expect(spec).toMatchObject({
			spec: { videoId: MARKUP_VIDEO, title: 'Offline </script><!--', startTime: 5 },
			isAuthenticated: false,
			recordHistory: false,
			savePosition: true,
			ticket: expect.stringContaining(MARKUP_VIDEO),
		})

		const renewal = await context.request.get(
			`${instance.baseURL}/api/watch/${MARKUP_VIDEO}?parts=ticket`,
			{ headers: { 'x-sousvide-ticket': spec.ticket } },
		)

		expect(await renewal.json()).toMatchObject({ ticket: expect.any(String), errors: {} })
	})
})
