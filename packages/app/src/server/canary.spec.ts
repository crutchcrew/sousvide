import { spawn } from 'bun'
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env, execPath } from 'node:process'

import { Parser } from 'youtubei.js'

import { rssUploads } from '#/features/channel/canary'
import { parseVideoRenderer } from '#/server/video-card'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { assertSchema, searchVideoCards, videoCards } from './canary'

function thrown(run: () => void): Error {
	try {
		run()
	} catch (error) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		return error as Error
	}

	throw new Error('expected a shape error')
}

const upload = {
	id: 'DLOQOUWmRpI',
	channelId: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
	title: 'A video',
	uploadedAt: 1_700_000_000_000,
	views: 10,
}

const uploads = [upload, upload, upload]

/* A fresh process keeps these stub probes separate from the feature probes registered on import. */
async function sampleRun(script: string): Promise<string> {
	const directory = mkdtempSync(join(tmpdir(), 'sousvide-canary-'))

	try {
		const child = spawn(
			[
				execPath,
				'--no-env-file',
				'-e',
				`
import { file } from 'bun'
import { expect, setSystemTime } from 'bun:test'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerProbe, runCanary } from './canary'
import { captureResponse } from './canary-response'
const directory = join(process.env.SOUSVIDE_DATA_DIR, 'canary')
mkdirSync(directory)
let failing = true
let tick = 0
registerProbe('test-check', async () => {
  await captureResponse(new Response('{"unexpected":true}'))
  if (failing) throw new Error('fixture failure')
})
async function run() {
  setSystemTime(new Date(Date.UTC(2026, 11, 30, tick++)))
  await runCanary()
}
${script}
`,
			],
			{
				cwd: import.meta.dir,
				env: {
					PATH: env.PATH,
					SOUSVIDE_DATA_DIR: directory,
					SOUSVIDE_YOUTUBE_PROXY: 'http://127.0.0.1:9',
				},
				stdout: 'pipe',
				stderr: 'pipe',
			},
		)

		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		])

		if (exitCode !== 0) {
			throw new Error(`Canary sample test failed (${exitCode}): ${stdout}${stderr}`)
		}

		return stderr
	} finally {
		rmSync(directory, { recursive: true, force: true })
	}
}

// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
function card(overrides: Record<string, unknown> = {}) {
	return {
		id: 'DLOQOUWmRpI',
		title: 'A video',
		type: 'video',
		views: 5,
		duration: 120,
		publishedAt: 1_700_000_000_000,
		channel: { id: 'UCXuqSBlHAE6Xw-yeJA0Tunw' },
		...overrides,
	}
}

describe('parser canary', () => {
	it('saves one sample across repeated failures and logs each failure', async () => {
		const stderr = await sampleRun(`
await run()
await run()
await run()
expect(readdirSync(directory)).toEqual(['2026-12-30T00-00-00.000Z-test-check.json'])
expect(await file(join(directory, readdirSync(directory)[0])).json()).toEqual([
  { url: '', status: 200, body: { unexpected: true } },
])
`)

		expect(stderr.match(/\[canary\] test-check: shape changed/gu)).toHaveLength(3)
	}, 30_000)

	it('saves another sample after recovering and failing again', async () => {
		await sampleRun(`
await run()
failing = false
await run()
failing = true
await run()
await run()
expect(readdirSync(directory).sort()).toEqual([
  '2026-12-30T00-00-00.000Z-test-check.json',
  '2026-12-30T02-00-00.000Z-test-check.json',
])
`)
	}, 30_000)

	it('trims an existing pile to the newest five samples of exactly that check', async () => {
		await sampleRun(`
const old = Array.from({ length: 8 }, (_, i) => '2026-01-0' + (i + 1) + 'T00-00-00.000Z-test-check.json')
const untouched = [
  '2026-01-01T00-00-00.000Z-check.json',
  '2026-01-01T00-00-00.000Z-other-test-check.json',
  '2026-01-01T00-00-00.000Z-test-check-extra.json',
  'old-test-check.json',
  '2026-01-01T00-00-00.000Z-test-check.json.bak',
  '2026-01-01T00-00-00.000Z-test-check.json\\n',
]
for (const name of [...old, ...untouched]) writeFileSync(join(directory, name), 'keep')
const folder = '2026-01-01T00-00-00.001Z-test-check.json'
mkdirSync(join(directory, folder))
await run()
expect(readdirSync(directory).sort()).toEqual([
  ...old.slice(4), ...untouched, folder, '2026-12-30T00-00-00.000Z-test-check.json',
].sort())
`)
	}, 30_000)

	it('logs a failed delete and continues pruning the other old samples', async () => {
		const stderr = await sampleRun(`
import { spyOn } from 'bun:test'
import * as fs from 'node:fs/promises'
const old = Array.from({ length: 6 }, (_, i) => '2026-01-0' + (i + 1) + 'T00-00-00.000Z-test-check.json')
for (const name of old) writeFileSync(join(directory, name), 'old')
const read = fs.readdir
spyOn(fs, 'readdir').mockImplementation(async (...args) => {
  const entries = await read(...args)
  await fs.unlink(join(directory, old[0]))
  return entries
})
await run()
expect(readdirSync(directory).sort()).toEqual([
  ...old.slice(2), '2026-12-30T00-00-00.000Z-test-check.json',
].sort())
`)

		expect(stderr).toContain('could not delete sample 2026-01-01T00-00-00.000Z-test-check.json')
		expect(stderr).not.toContain('could not save sample')
	}, 30_000)

	describe('assertSchema', () => {
		it('passes a valid value and throws a shape error naming the bad path', () => {
			assertSchema(rssUploads, uploads)

			const error = thrown(() => {
				assertSchema(rssUploads, [upload, { ...upload, views: -1 }, upload])
			})

			expect(error.name).toBe('CanaryShapeError')
			expect(error.message).toContain('[1].views')
		})

		it('trims long summaries', () => {
			const bad = Array.from({ length: 30 }, () => ({ ...upload, title: ' ', views: -1 }))
			expect(
				thrown(() => {
					assertSchema(rssUploads, bad)
				}).message.length,
			).toBeLessThanOrEqual(200)
		})
	})

	describe('rss schema', () => {
		it('requires at least three entries', () => {
			expect(
				thrown(() => {
					assertSchema(rssUploads, [upload])
				}).message,
			).toContain('at least 3 items')
		})

		it('rejects an empty title and an invalid id', () => {
			expect(
				thrown(() => {
					assertSchema(rssUploads, [upload, upload, { ...upload, title: ' ' }])
				}).message,
			).toContain('[2].title')
			expect(
				thrown(() => {
					assertSchema(rssUploads, [{ ...upload, id: 'x' }, upload, upload])
				}).message,
			).toContain('[0].id')
		})
	})

	describe('videoCards schema', () => {
		const cards = [card(), card(), card()]

		it('accepts valid cards, with a null channel id when not required', () => {
			assertSchema(videoCards, cards)
			assertSchema(videoCards, [card({ channel: { id: null } }), card(), card()])
			assertSchema(searchVideoCards, cards)
		})

		it('rejects a bad view count with its path', () => {
			expect(
				thrown(() => {
					assertSchema(videoCards, [card(), card({ views: -1 }), card()])
				}).message,
			).toContain('[1].views')
		})

		it('requires a channel id only for search cards', () => {
			const withoutChannel = [card({ channel: { id: null } }), card(), card()]
			expect(
				thrown(() => {
					assertSchema(searchVideoCards, withoutChannel)
				}).message,
			).toContain('[0].channel.id')
		})

		it('accepts a parsed collaboration card, which names its main channel', () => {
			const collaborators = [
				{ id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', name: 'Linus Tech Tips', handle: 'LinusTechTips' },
				{ id: 'UCBur6ZOAqhjRs9PadDArozQ', name: 'BocaBola', handle: 'BocaBola_' },
			]

			const parsed = parseVideoRenderer(
				Parser.parseItem(youtubeSearchVideoFactory.transient({ collaborators }).build()),
			)

			assertSchema(searchVideoCards, [parsed, card(), card()])
		})

		it('still rejects a parsed card with no channel at all', () => {
			const parsed = parseVideoRenderer({
				type: 'Video',
				video_id: 'DLOQOUWmRpI',
				title: { text: 'A video' },
				author: { name: 'Nobody' },
			})

			expect(
				thrown(() => {
					assertSchema(searchVideoCards, [parsed, card(), card()])
				}).message,
			).toContain('[0].channel.id')
		})

		it('requires a parsed duration on a recorded video', () => {
			const noDurations = [
				card({ duration: null }),
				card({ duration: null }),
				card({ duration: null }),
			]

			expect(
				thrown(() => {
					assertSchema(videoCards, noDurations)
				}).message,
			).toContain('duration')
		})
	})
})
