import { invariant } from '@crutchcrew/invariant'
import { expect, test, type Browser } from '@playwright/test'

import { videoId } from './setup/helpers'

/** Milliseconds from navigation to the first `timeupdate` past 0, in a fresh browser context. */
async function firstFrame(browser: Browser, baseURL: string | undefined): Promise<number> {
	const context = await browser.newContext({ baseURL })

	try {
		const page = await context.newPage()
		await page.addInitScript(() => {
			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
			const state = globalThis as typeof globalThis & { firstFrameMs?: number }
			// Capture before hydration creates the video element, and start playback immediately.
			document.addEventListener(
				'timeupdate',
				(event) => {
					const video = event.target

					if (
						video instanceof HTMLVideoElement &&
						video.currentTime > 0 &&
						state.firstFrameMs === undefined
					) {
						state.firstFrameMs = performance.now()
					}
				},
				true,
			)

			const observer = new MutationObserver(() => {
				const video = document.querySelector('video')

				if (!video) {
					return
				}

				video.muted = true
				video.autoplay = true
				// oxlint-disable-next-line eslint/no-empty-function, eslint/no-void
				void video.play().catch(() => {})
				observer.disconnect()
			})

			observer.observe(document, { childList: true, subtree: true })
		})
		// `helpers.ts` supplies the stable prerecorded VOD id.
		const response = await page.goto(`/watch?v=${videoId}`, { waitUntil: 'commit' })
		expect(response?.ok()).toBe(true)

		const frame = await page.waitForFunction(
			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
			() => (globalThis as typeof globalThis & { firstFrameMs?: number }).firstFrameMs,
			undefined,
			{ timeout: 30_000 },
		)

		// oxlint-disable-next-line typescript/no-non-null-assertion
		return (await frame.jsonValue())!
	} finally {
		await context.close()
	}
}

test.describe('performance', () => {
	test('cold watch first timeupdate is under 2 seconds @youtube', async ({ browser, baseURL }) => {
		// The budget is for a cold browser. The first playback after the server starts also creates the
		// BotGuard minter and loads YouTube's player script (measured 3.4–4.3 s vs ~1.6 s, 2026-10-04),
		// so it's logged, not asserted.
		const serverCold = await firstFrame(browser, baseURL)
		invariant.log(`Watch first frame, cold server: ${serverCold.toFixed(0)} ms`)
		const elapsed = await firstFrame(browser, baseURL)
		invariant.log(`Watch first frame, cold browser: ${elapsed.toFixed(0)} ms (budget 2000 ms)`)
		expect(elapsed).toBeLessThan(2000)
	})
})
