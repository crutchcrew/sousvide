/*
 * Whether YouTube let this machine play videos, read from what the built app answers. `BLOCKED` is
 * only for a bot check that the app or YouTube's own wording proves; a failure nobody explained never is.
 */
import type { APIResponse, Page, Response } from '@playwright/test'
import { type } from 'arktype'

import { ownAddress, videoId } from './helpers'

const ANSWER_TIMEOUT_MS = 60_000

/** Several times what a cold server and browser take to the first frame. */
const MEDIA_TIMEOUT_MS = 30_000

/** The proxied manifests and segments, and the IOS segments of a live stream. */
const MEDIA_PATH = /^\/player\/(?:proxy\/(?:api\/manifest|videoplayback)|[^/]+\/live)(?:\/|$)/u

/** What `/watch` and the player's own request can look like when the video can't play. */
export type AccessProblem = `${'BLOCKED' | 'UPSTREAM' | 'UNEXPECTED'}: ${string}`

/** An answer of the app. Null when none came in time. */
export type Answer = { status: number; body: string } | null

/** What the answers of `/api/watch/<id>` are judged by. */
const watchAnswer = type({
	'error?': { code: 'string' },
	'video?': type({ playability: { status: 'string', reason: 'string | null' } }).or('null'),
	'playback?': 'object | null',
	'errors?': { 'playback?': { code: 'string', message: 'string' } },
})

export type WatchAnswer = typeof watchAnswer.infer

const watchAnswerJson = type('string.json.parse').to(watchAnswer)

function blocked(evidence: string): AccessProblem {
	return `BLOCKED: YouTube refused this runner; playback NOT tested (${evidence})`
}

function upstream(evidence: string): AccessProblem {
	return `UPSTREAM: cause not established, see the server log (${evidence})`
}

function unexpected(evidence: string): AccessProblem {
	return `UNEXPECTED: possible regression (${evidence})`
}

/** Empty for an answer that isn't the route's. */
function parse(answer: Answer): WatchAnswer {
	const parsed = watchAnswerJson(answer?.body ?? '')

	return parsed instanceof type.errors ? {} : parsed
}

/** What is wrong with the watch page; null for a page that shows the video. */
export function pageProblem(answer: Answer): AccessProblem | null {
	if (answer === null) {
		return unexpected('/watch did not answer in time')
	}

	const { status, body } = answer
	const heading = /<h1\b[^>]*>(?<text>[^<]*)/u.exec(body)?.groups?.text.trim()

	// The app shows this page only when YouTube asked it to sign in for a video that isn't private.
	if (status === 503 && heading === 'YouTube is blocking this server') {
		return blocked('/watch answered 503 with the bot check page')
	}

	if (status !== 200) {
		return unexpected(`/watch answered ${status}`)
	}

	return heading === 'Video unavailable' ? upstream('/watch says "Video unavailable"') : null
}

/** Whether `?parts=video` proves the refusal: the route's own 503, or YouTube's bot check wording. */
function provesBlock(video: Answer): boolean {
	const { error, video: part } = parse(video)

	return (
		// This route answers so only while YouTube blocks the server; its own rate limit is a 429.
		(video?.status === 503 && error?.code === 'RATE_LIMITED') ||
		(part?.playability.status === 'login_required' &&
			/not a bot/iu.test(part.playability.reason ?? ''))
	)
}

/** Why there is nothing to play, from the player's answer and the video's. */
function refusalProblem(
	{ code, message }: { code: string; message: string },
	video: Answer,
): AccessProblem {
	const { status, reason } = parse(video).video?.playability ?? { status: 'unknown', reason: null }
	const evidence = `playback ${code}: ${message}; video ${status}: ${reason ?? 'no reason'}`

	// `BLOCKED` is any demand to sign in, an age gate too, and the app keeps YouTube's reason to itself.
	if (code === 'BLOCKED' && status === 'ok') {
		return upstream('YouTube asked for a sign-in to play a public video, for a reason unknown here')
	}

	return code === 'UPSTREAM' ? upstream(evidence) : unexpected(evidence)
}

/**
 * What is wrong with the player's answer; null when there is something to play. `video` is the same
 * video's `?parts=video`: the app also reports `BLOCKED` for a private or age-restricted video.
 */
export function playbackProblem(answer: Answer, video: Answer): AccessProblem | null {
	if (answer === null) {
		return unexpected('the player got no playback answer in time')
	}

	const { playback, errors } = parse(answer)

	if (answer.status === 200 && playback !== undefined && playback !== null) {
		return null
	}

	if (provesBlock(video)) {
		return blocked('the video answers with the bot check')
	}

	return errors?.playback === undefined
		? unexpected(`the player's request answered ${answer.status} without playback or its error`)
		: refusalProblem(errors.playback, video)
}

/**
 * Why granted playback showed nothing. `refused`: the media requests that failed. They don't prove
 * that YouTube blocks the runner, and the app's proxy can be what failed them.
 */
export function mediaProblem(refused: readonly string[], video: Answer): AccessProblem {
	if (provesBlock(video)) {
		return blocked('the video answers with the bot check')
	}

	return refused.length > 0
		? upstream(`playback was granted, but ${refused.join(', ')}`)
		: unexpected('playback was granted and no media request failed, but the video did not play')
}

function admit(problem: AccessProblem | null): void {
	if (problem !== null) {
		throw new Error(problem)
	}
}

async function read(response: Response | APIResponse | null): Promise<Answer> {
	return response === null
		? null
		: { status: response.status(), body: await response.text().catch(() => '') }
}

/** Waits for the app's answer to a request; null when there is none in time. */
async function answerTo(page: Page, matches: (url: URL) => boolean): Promise<Response | null> {
	return page
		.waitForResponse((response) => matches(new URL(response.url())), { timeout: ANSWER_TIMEOUT_MS })
		.catch(() => null)
}

/** The video's own answer. It costs YouTube requests, so it is asked for only to explain a failure. */
async function videoAnswer(page: Page, pathname: string): Promise<Answer> {
	return read(await page.request.get(`${pathname}?parts=video`).catch(() => null))
}

async function checkPlayback(page: Page, response: Response | null): Promise<void> {
	const answer = await read(response)

	if (response !== null && playbackProblem(answer, null) !== null) {
		const { pathname } = new URL(response.url())

		admit(playbackProblem(answer, await videoAnswer(page, pathname)))
	}

	admit(playbackProblem(answer, null))
}

/**
 * Runs `navigate`, which leads to a watch page, and fails at once, saying why, when YouTube's refusal
 * or another failure leaves nothing to test. `playback`: the test needs the video to play.
 */
export async function reachWatch(
	page: Page,
	navigate: () => Promise<Response | null> | Promise<void>,
	{ playback }: { playback: boolean },
): Promise<void> {
	if (playback) {
		// The player's rate limit is per address: tests that fail one after another would run into it.
		await ownAddress(page)
	}

	// Both listen before the navigation starts.
	const watchPage = answerTo(page, (url) => url.pathname === '/watch')

	const played = playback
		? answerTo(
				page,
				(url) =>
					url.pathname.startsWith('/api/watch/') &&
					url.searchParams.get('parts')?.split(',').includes('playback') === true,
			)
		: null

	async function check(): Promise<void> {
		admit(pageProblem(await read(await watchPage)))

		if (played !== null) {
			await checkPlayback(page, await played)
		}
	}

	// Together: a page that never answers would keep `navigate` waiting past the test's own timeout.
	await Promise.all([navigate(), check()])
}

/** Opens a video's watch page (`reachWatch`). */
export async function openWatch(
	page: Page,
	{
		id = videoId,
		playback = false,
		waitUntil,
	}: { id?: string; playback?: boolean; waitUntil?: 'commit' } = {},
): Promise<void> {
	await reachWatch(page, async () => page.goto(`/watch?v=${id}`, { waitUntil }), { playback })
}

/** Whether the page's video plays for a second, in time. `played` leaves out what a seek skips. */
async function plays(page: Page): Promise<boolean> {
	const limit = { timeout: MEDIA_TIMEOUT_MS }

	async function start(): Promise<void> {
		await page.locator('video').evaluate(
			(element: HTMLVideoElement) => {
				element.muted = true
				// oxlint-disable-next-line eslint/no-void
				void element.play().catch(() => null)
			},
			null,
			limit,
		)
	}

	async function hasPlayed(): Promise<void> {
		await page.waitForFunction(
			() => {
				const played = document.querySelector('video')?.played
				let seconds = 0

				for (let index = 0; index < (played?.length ?? 0); index += 1) {
					seconds += (played?.end(index) ?? 0) - (played?.start(index) ?? 0)
				}

				return seconds >= 1
			},
			null,
			limit,
		)
	}

	return Promise.all([start(), hasPlayed()]).then(
		() => true,
		() => false,
	)
}

/** Opens the fixed video and plays it, and fails saying why when its media doesn't arrive. */
export async function playMedia(page: Page): Promise<void> {
	const refused = new Set<string>()

	page.on('response', (response) => {
		const { pathname } = new URL(response.url())

		if (response.status() >= 400 && MEDIA_PATH.test(pathname)) {
			const kind = pathname.includes('/api/manifest/') ? 'manifest' : 'segment'

			refused.add(`a ${kind} request answered ${response.status()}`)
		}
	})

	await openWatch(page, { playback: true })

	if (!(await plays(page))) {
		admit(mediaProblem([...refused], await videoAnswer(page, `/api/watch/${videoId}`)))
	}
}
