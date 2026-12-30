import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'
import { setImmediate } from 'node:timers/promises'

import { environmentSnapshot, parseConfig } from './config'
import { getDeArrowBranding } from './dearrow'

const BASE = 'https://dearrow.example.test'

const MINUTE = 60_000

/** Both hash to `88cf…`. */
const ONE = 'video000001'

const TWO = 'video001704'

/** Hashes to `5f6b…`. */
const OTHER = 'dQw4w9WgXcQ'

const NOTHING = { titles: [], thumbnails: [], casualVotes: [] }

function title(text: string, { votes = 0, locked = false, original = false } = {}) {
	return { title: text, votes, locked, original }
}

function thumbnail(timestamp: number | null, { votes = 0, original = false } = {}) {
	return { timestamp, votes, locked: false, original }
}

const bothTitled = {
	[ONE]: { ...NOTHING, titles: [title('One')] },
	[TWO]: { ...NOTHING, titles: [title('Two')] },
}

const otherTitled = { [OTHER]: { ...NOTHING, titles: [title('Other')] } }

/** What the stubbed server answers, and the URLs it was asked for. */
let reply: (init?: RequestInit) => Response | Promise<Response>

let requests: string[] = []

let now = Date.now()

async function titles(...videoIds: string[]) {
	const found = await getDeArrowBranding(videoIds, BASE)

	return [...found.values()].map((branding) => branding.title)
}

async function pickedTitle(...submissions: ReturnType<typeof title>[]) {
	reply = () => Response.json({ [ONE]: { ...NOTHING, titles: submissions } })

	return titles(ONE)
}

function later(minutes: number) {
	setSystemTime(now + minutes * MINUTE)
}

/** The lookup fails, sends nothing for five minutes, then asks again. */
async function expectBackoff() {
	expect(await titles(ONE)).toEqual([])
	expect(requests).toHaveLength(1)

	reply = () => Response.json({ ...bothTitled, ...otherTitled })

	later(4)
	expect(await titles(ONE, OTHER)).toEqual([])
	expect(requests).toHaveLength(1)

	later(6)
	expect(await titles(ONE, OTHER)).toEqual(['One', 'Other'])
}

describe('getDeArrowBranding', () => {
	beforeEach(() => {
		// Every test starts past the previous one's cache and backoff.
		now += 24 * 60 * MINUTE
		setSystemTime(now)
		requests = []
		reply = () => Response.json(bothTitled)

		spyOn(globalThis, 'fetch').mockImplementation(
			Object.assign(
				async (input: string | URL | Request, init?: RequestInit) => {
					requests.push(new Request(input).url)

					return reply(init)
				},
				{ preconnect: fetch.preconnect },
			),
		)
	})

	afterEach(() => {
		mock.restore()
		setSystemTime()
	})

	describe('requests', () => {
		it('asks once per hash prefix, never with the video ID', async () => {
			expect(await titles(ONE, OTHER, TWO, ONE)).toEqual(['One', 'Two'])
			expect(requests).toEqual([`${BASE}/api/branding/88cf`, `${BASE}/api/branding/5f6b`])
		})

		it('asks a few prefixes at a time, in background refreshes too', async () => {
			let running = 0
			let most = 0

			reply = async () => {
				running += 1
				most = Math.max(most, running)
				await setImmediate()
				running -= 1

				return Response.json({})
			}

			const videoIds = Array.from({ length: 30 }, (_, index) => `few${index}`)

			await titles(...videoIds)
			expect(requests).toHaveLength(30)

			// The stale answers come back at once; a list's new prefix waits behind their 30 refreshes.
			later(16)
			await titles(...videoIds)
			await getDeArrowBranding([ONE], BASE, MINUTE)
			expect(requests).toHaveLength(61)
			expect(most).toBe(6)
		})

		it.each([
			['a prefix of its own', OTHER, '5f6b'],
			['a prefix the list has queued', ONE, '88cf'],
		])('lets a lookup without a budget go ahead of a list: %s', async (_name, id, prefix) => {
			const listed = Array.from({ length: 12 }, (_, index) => `list${index}`)

			await Promise.all([
				getDeArrowBranding([...listed, ONE], BASE, MINUTE),
				getDeArrowBranding([id], BASE),
			])
			// The list's first six were already out.
			expect(requests[6]).toBe(`${BASE}/api/branding/${prefix}`)
		})

		it('sends nothing when the instance sets an empty URL', async () => {
			const settings = parseConfig(environmentSnapshot({ SOUSVIDE_DEARROW_URL: '' }))

			expect(settings.SOUSVIDE_DEARROW_URL).toBe('')
			expect(await getDeArrowBranding([ONE], settings.SOUSVIDE_DEARROW_URL)).toEqual(new Map())
			expect(requests).toEqual([])
		})

		it('keeps an empty thumbnail server URL, which hides the thumbnails setting', () => {
			const settings = parseConfig(environmentSnapshot({ SOUSVIDE_DEARROW_THUMBNAIL_URL: '' }))

			expect(settings.SOUSVIDE_DEARROW_THUMBNAIL_URL).toBe('')
		})
	})

	describe('picking', () => {
		it('takes the first title that is not voted down', async () => {
			expect(
				await pickedTitle(title('Untrusted', { votes: -1 }), title('Best'), title('Next')),
			).toEqual(['Best'])
		})

		it('trusts a locked title whatever its votes', async () => {
			expect(
				await pickedTitle(title('Locked', { votes: -3, locked: true }), title('Next')),
			).toEqual(['Locked'])
		})

		it('keeps the original when voters put it first', async () => {
			expect(await pickedTitle(title('Uploaded', { original: true }), title('Next'))).toEqual([])
		})

		it('has nothing when every title is voted down', async () => {
			expect(await pickedTitle(title('Untrusted', { votes: -1 }))).toEqual([])
		})

		it('strips the `>` hint before a word and keeps any other', async () => {
			expect(await pickedTitle(title('>iPhone vs >macOS: a > b, x>y'))).toEqual([
				'iPhone vs macOS: a > b, x>y',
			])
		})

		it('picks the thumbnail on its own and keeps the casual votes', async () => {
			const casualVotes = [{ id: 'funny', count: 2, title: 'as uploaded' }]

			reply = () =>
				Response.json({
					[ONE]: { ...NOTHING, thumbnails: [thumbnail(1, { votes: -1 }), thumbnail(12.5)] },
					[TWO]: {
						titles: [],
						thumbnails: [thumbnail(null, { original: true }), thumbnail(3)],
						casualVotes,
					},
				})

			expect(await getDeArrowBranding([ONE, TWO], BASE)).toEqual(
				new Map([
					[ONE, { title: null, thumbnailTime: 12.5, casualVotes: [] }],
					[TWO, { title: null, thumbnailTime: null, casualVotes }],
				]),
			)
		})
	})

	describe('cache', () => {
		it('answers for every video under the prefix after asking for one', async () => {
			expect(await titles(ONE)).toEqual(['One'])
			expect(await titles(TWO)).toEqual(['Two'])
			expect(requests).toHaveLength(1)
		})

		it('asks again after an hour when the video had something', async () => {
			await titles(ONE)

			later(59)
			await titles(ONE)
			expect(requests).toHaveLength(1)

			later(61)
			await titles(ONE)
			expect(requests).toHaveLength(2)
		})

		it('asks again after 15 minutes when it had nothing, whatever others had', async () => {
			reply = () => Response.json({ [TWO]: bothTitled[TWO] })
			await titles(ONE)

			later(14)
			await titles(ONE)
			expect(requests).toHaveLength(1)

			later(16)
			await titles(ONE)
			expect(requests).toHaveLength(2)
		})
	})

	describe('failures', () => {
		it('gives up after 1.5 seconds', async () => {
			const timeout = spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())

			reply = (init) => {
				init?.signal?.throwIfAborted()

				return Response.json(bothTitled)
			}

			await expectBackoff()
			expect(timeout).toHaveBeenCalledWith(1500)
		})

		it('refuses an oversized body', async () => {
			reply = () => new Response(' '.repeat(1024 * 1024) + JSON.stringify(bothTitled))
			await expectBackoff()
		})

		it('refuses an error status', async () => {
			reply = () => Response.json(bothTitled, { status: 503 })
			await expectBackoff()
		})

		it('refuses an unexpected shape', async () => {
			reply = () => Response.json({ [ONE]: { titles: 'none' } })
			await expectBackoff()
		})

		it('takes a 404 as an empty answer, not as an outage', async () => {
			reply = () => Response.json({}, { status: 404 })
			expect(await titles(ONE)).toEqual([])

			reply = () => Response.json(otherTitled)
			expect(await titles(OTHER)).toEqual(['Other'])
		})

		it('keeps cached answers through an outage and backs off after a failed refresh', async () => {
			await titles(ONE)

			// Past the hour the cached answer is served while a refresh runs behind it.
			later(61)
			reply = () => Response.json({}, { status: 503 })
			expect(await titles(ONE)).toEqual(['One'])
			await setImmediate()
			expect(requests).toHaveLength(2)

			expect(await titles(ONE, OTHER)).toEqual(['One'])
			expect(requests).toHaveLength(2)
		})
	})
})
