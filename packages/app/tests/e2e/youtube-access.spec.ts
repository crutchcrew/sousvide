import { file, serve, spawn, stripANSI } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env, execPath } from 'node:process'

import { expect, test } from '@playwright/test'

import { pageProblem, playbackProblem, type Answer, type WatchAnswer } from './setup/youtube-access'

function page(title: string, status = 200): Answer {
	return { status, body: `<title>sousvide</title><h1 class="title">${title}</h1>` }
}

function json(body: WatchAnswer, status = 200): Answer {
	return { status, body: JSON.stringify(body) }
}

function refused(code: string): Answer {
	return json({ playback: null, errors: { playback: { code, message: 'No' } } })
}

function video(status: string, reason: string | null = null): Answer {
	return json({ video: { playability: { status, reason } }, errors: {} })
}

const botCheck = video('login_required', 'Sign in to confirm you’re not a bot')

const blockedRoute = json({ error: { code: 'RATE_LIMITED' } }, 503)

const pages: [string, Answer, RegExp | null][] = [
	['a video', page('A video'), null],
	['the bot check page', page('YouTube is blocking this server', 503), /^BLOCKED: /u],
	['another 503', page('Service unavailable', 503), /^UNEXPECTED: /u],
	['a video named like the bot check page', page('YouTube is blocking this server'), null],
	['a video that did not load', page('Video unavailable'), /^UPSTREAM: /u],
	['a crash', page('Something went wrong', 500), /^UNEXPECTED: /u],
	['no answer', null, /^UNEXPECTED: /u],
]

const playbacks: [string, Answer, Answer, RegExp | null][] = [
	['something to play', json({ playback: { protocol: 'sabr' }, errors: {} }), null, null],
	['a refusal of a public video', refused('BLOCKED'), video('ok'), /^BLOCKED: /u],
	['the bot check', refused('BLOCKED'), botCheck, /^BLOCKED: /u],
	['a blocked route', refused('BLOCKED'), blockedRoute, /^BLOCKED: /u],
	['a private video', refused('BLOCKED'), video('login_required', 'Private video'), /^UNEXP/u],
	['an age gate', refused('BLOCKED'), video('age_restricted', 'Confirm your age'), /^UNEXP/u],
	['a refusal nothing explains', refused('BLOCKED'), null, /^UNEXPECTED: /u],
	['another 503 for the video', refused('BLOCKED'), json({}, 503), /^UNEXPECTED: /u],
	['a YouTube failure', refused('UPSTREAM'), video('ok'), /^UPSTREAM: /u],
	['our own rate limit', refused('RATE_LIMITED'), video('ok'), /^UNEXPECTED: /u],
	['a malformed answer', { status: 200, body: '<html>' }, video('ok'), /^UNEXPECTED: /u],
	['no playback and no error', json({ errors: {} }), video('ok'), /^UNEXPECTED: /u],
	['no answer', null, botCheck, /^UNEXPECTED: /u],
]

async function freePort(): Promise<string> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	return `${port}`
}

/** Runs the nightly suite against a made-up YouTube, and answers what it reports. */
async function runNightly(
	youtube: 'blocked' | 'blocked-later',
	...specs: string[]
): Promise<{ exitCode: number; output: string; summary: string }> {
	const dir = await mkdtemp(join(tmpdir(), 'sousvide-nightly-'))

	try {
		const summary = join(dir, 'summary.md')

		const run = spawn(
			[
				execPath,
				'--bun',
				'playwright',
				'test',
				'--grep',
				'@youtube',
				'--output',
				join(dir, 'results'),
				...specs,
			],
			{
				env: {
					...env,
					// This run's own values, which the other must work out for itself.
					E2E_NIGHTLY: undefined,
					E2E_DATABASE_PATH: undefined,
					E2E_DOCS_DATABASE_PATH: undefined,
					E2E_PORT: await freePort(),
					E2E_DEARROW_PORT: await freePort(),
					E2E_YOUTUBE: youtube,
					E2E_YOUTUBE_PRELOAD: './tests/e2e/setup/youtube-access-youtube.ts',
					GITHUB_ACTIONS: 'true',
					GITHUB_STEP_SUMMARY: summary,
					PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'report'),
				},
				stdout: 'pipe',
				stderr: 'ignore',
			},
		)

		const output = stripANSI(await new Response(run.stdout).text())

		return { exitCode: await run.exited, output, summary: await file(summary).text() }
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
}

test.describe('YouTube access', () => {
	for (const [name, answer, problem] of pages) {
		test(`the watch page: ${name}`, () => {
			expect(pageProblem(answer) ?? '').toMatch(problem ?? /^$/u)
		})
	}

	for (const [name, answer, part, problem] of playbacks) {
		test(`the player: ${name}`, () => {
			expect(playbackProblem(answer, part) ?? '').toMatch(problem ?? /^$/u)
		})
	}

	test('a blocked nightly run is one failure, and no other test runs', async () => {
		const { exitCode, output, summary } = await runNightly('blocked')

		expect(exitCode).toBe(1)
		expect(output).toMatch(/^ +1 failed$/mu)
		expect(output).toMatch(/^ +\d+ did not run$/mu)
		expect(output).not.toMatch(/^ +\d+ passed/mu)
		expect(output).toMatch(/^::error title=YouTube smoke tests::BLOCKED: 0 passed, 0 failed, /mu)
		expect(summary).toContain('### YouTube smoke tests: BLOCKED')
	})

	test('a block after the access check still fails as one', async () => {
		const { exitCode, summary } = await runNightly('blocked-later', 'heatmap.spec.ts')

		expect(exitCode).toBe(1)
		expect(summary).toContain('### YouTube smoke tests: BLOCKED')
		expect(summary).toContain('0 passed, 1 failed, 0 not run')
	})
})
