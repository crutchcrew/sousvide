import { afterEach, beforeEach, describe, expect, it, jest, mock } from 'bun:test'

import { chatMessageFactory } from '#tests/factories/chat'

import type { ChatResult, FetchChat } from './chat-api'
import { ReplayChat } from './replay-chat'

/** One message every five seconds, and ten to a page: `first` opens at the asked time, `<ms>` goes on from there. */
const EVERY_MS = 5000

const PAGE_MS = 50_000

function pageFrom(startMs: number): ChatResult {
	const items = Array.from({ length: PAGE_MS / EVERY_MS }, (_, index) => {
		const offsetMs = startMs + index * EVERY_MS

		return chatMessageFactory.build({ id: `at-${offsetMs / 1000}`, offsetMs })
	})

	return { kind: 'ok', page: { items, nextCursor: `${startMs + PAGE_MS}`, waitMs: 5000 } }
}

async function follow(chat: ReplayChat, seconds: number, paused = false) {
	chat.follow({ seconds, paused })

	for (let turn = 0; turn < 10; turn += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Lets the chain of promises run out.
		await Promise.resolve()
	}
}

function shown(chat: ReplayChat) {
	return chat.lines.map(({ id }) => id)
}

describe('ReplayChat', () => {
	const fetchPage = mock<FetchChat>()

	function requests() {
		return fetchPage.mock.calls.map(([, { cursor, timeMs }]) => [cursor, timeMs])
	}

	function open() {
		const chat = new ReplayChat({ videoId: 'pastVideo00', cursor: 'first', fetchPage })
		chat.setActive(true)

		return chat
	}

	beforeEach(() => {
		jest.useFakeTimers()
		fetchPage.mockReset()
		fetchPage.mockImplementation(async (_, { cursor, timeMs }) =>
			pageFrom(cursor === 'first' ? (timeMs ?? 0) : Number(cursor)),
		)
	})

	afterEach(() => {
		jest.useRealTimers()
	})

	it('lets a line out when the player reaches it', async () => {
		const chat = open()

		await follow(chat, 0)
		expect(shown(chat)).toEqual(['at-0'])
		await follow(chat, 4.9)
		expect(shown(chat)).toEqual(['at-0'])
		await follow(chat, 10)
		expect(shown(chat)).toEqual(['at-0', 'at-5', 'at-10'])
	})

	it('asks for the next page 15 seconds before it is due', async () => {
		const chat = open()

		await follow(chat, 0)
		await follow(chat, 30)
		expect(requests()).toEqual([['first', 0]])
		await follow(chat, 30.1)
		expect(requests()).toEqual([
			['first', 0],
			['50000', 30_100],
		])
	})

	it('asks for nothing while paused', async () => {
		const chat = open()

		await follow(chat, 0, true)
		await follow(chat, 120, true)
		jest.advanceTimersByTime(60_000)
		expect(fetchPage).not.toHaveBeenCalled()
		await follow(chat, 120)
		expect(requests()).toEqual([['first', 120_000]])
	})

	it.each([
		['a seek back', 20],
		['a jump past a minute', 91],
	])('starts over at the new time after %s', async (_, seconds) => {
		const chat = open()

		await follow(chat, 30)
		jest.advanceTimersByTime(1000)
		await follow(chat, seconds)

		expect(requests()).toEqual([
			['first', 30_000],
			['first', seconds * 1000],
		])
		expect(shown(chat)).toEqual([`at-${seconds}`])
	})

	it.each([
		['playing', false],
		['paused', true],
	])('takes small steps back while %s for a seek once they add up', async (_, paused) => {
		const chat = open()

		await follow(chat, 28)
		await follow(chat, 30)
		await follow(chat, 33)
		expect(shown(chat)).toEqual(['at-28', 'at-33'])
		await follow(chat, 32.5, paused)
		await follow(chat, 32, paused)
		expect(shown(chat)).toEqual(['at-28', 'at-33'])
		jest.advanceTimersByTime(1000)
		await follow(chat, 31.5, paused)
		expect(shown(chat)).not.toContain('at-33')
		await follow(chat, 31.5)
		expect(requests()).toEqual([
			['first', 28_000],
			['first', 31_500],
		])
	})

	it('drops its lines when it comes back from a failure past what it had fetched', async () => {
		const chat = open()

		await follow(chat, 0)
		fetchPage.mockResolvedValueOnce({ kind: 'failed' })
		await follow(chat, 40)
		expect(chat.status).toBe('error')
		expect(shown(chat)).toHaveLength(9)
		jest.advanceTimersByTime(20_000)
		await follow(chat, 60)
		expect(shown(chat)).toEqual(['at-60'])
	})

	it('keeps its lines when it comes back from a failure in time', async () => {
		const chat = open()

		await follow(chat, 0)
		fetchPage.mockResolvedValueOnce({ kind: 'failed' })
		await follow(chat, 39)

		/* Asked for before the 45 seconds fetched were over, and answered after. */
		const answer = Promise.withResolvers<ChatResult>()
		fetchPage.mockReturnValueOnce(answer.promise)
		jest.advanceTimersByTime(5000)
		await follow(chat, 44)
		await follow(chat, 46)
		answer.resolve(pageFrom(44_000))
		await follow(chat, 46)
		expect(chat.status).toBe('ready')
		expect(shown(chat)).toContain('at-0')
	})

	it('drops the old answer when a seek overtakes it', async () => {
		const answer = Promise.withResolvers<ChatResult>()
		fetchPage.mockReturnValueOnce(answer.promise)

		const chat = open()

		await follow(chat, 300)
		jest.advanceTimersByTime(1000)
		await follow(chat, 100)
		expect(fetchPage.mock.calls[0]?.[1].signal.aborted).toBe(true)
		answer.resolve(pageFrom(300_000))
		await follow(chat, 100.5)
		expect(shown(chat)).toEqual(['at-100'])
	})

	it('goes on after a jump of less than a minute, with what it skipped', async () => {
		const chat = open()

		await follow(chat, 0)
		await follow(chat, 40)
		expect(shown(chat)).toHaveLength(9)
		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
	})

	it('follows the player again once it is back in sight', async () => {
		const chat = open()

		await follow(chat, 0)
		chat.setActive(false)
		await follow(chat, 200)
		expect(fetchPage).toHaveBeenCalledTimes(1)
		jest.advanceTimersByTime(1000)
		chat.setActive(true)
		await follow(chat, 200)
		expect(requests()).toEqual([
			['first', 0],
			['first', 200_000],
		])
	})

	it('keeps to Retry-After through seeks', async () => {
		fetchPage.mockResolvedValueOnce({ kind: 'busy', retryAfter: 30 })

		const chat = open()

		await follow(chat, 0)
		expect(chat.status).toBe('busy')
		await follow(chat, 500)
		jest.advanceTimersByTime(29_999)
		await follow(chat, 100)
		expect(fetchPage).toHaveBeenCalledTimes(1)
		jest.advanceTimersByTime(1)
		await follow(chat, 101)
		expect(fetchPage).toHaveBeenCalledTimes(2)
		expect(chat.status).toBe('ready')
	})

	it('waits after a page that got no further, and only the least gap after a seek', async () => {
		fetchPage.mockImplementation(async () => ({
			kind: 'ok',
			page: { items: [], nextCursor: 'more', waitMs: 5000 },
		}))

		const chat = open()

		await follow(chat, 0)
		await follow(chat, 1)
		expect(fetchPage).toHaveBeenCalledTimes(1)
		jest.advanceTimersByTime(5000)
		await follow(chat, 5)
		expect(fetchPage).toHaveBeenCalledTimes(2)
		await follow(chat, 300)
		expect(fetchPage).toHaveBeenCalledTimes(2)
		jest.advanceTimersByTime(1000)
		await follow(chat, 301)
		expect(requests().at(-1)).toEqual(['first', 301_000])
	})
})
