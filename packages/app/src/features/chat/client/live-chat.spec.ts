import { afterEach, beforeEach, describe, expect, it, jest, mock } from 'bun:test'

import { chatMessageFactory, chatPageFactory } from '#tests/factories/chat'

import type { ChatResult, FetchChat } from './chat-api'
import { LiveChat } from './live-chat'

async function settle() {
	for (let turn = 0; turn < 5; turn += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Lets the chain of promises run out.
		await Promise.resolve()
	}
}

async function advance(ms: number) {
	jest.advanceTimersByTime(ms)
	await settle()
}

describe('LiveChat', () => {
	const fetchPage = mock<FetchChat>()

	function cursors() {
		return fetchPage.mock.calls.map(([, { cursor }]) => cursor)
	}

	function open() {
		const chat = new LiveChat({ videoId: 'liveVideo00', cursor: 'first', fetchPage })
		chat.setActive(true)

		return chat
	}

	beforeEach(() => {
		jest.useFakeTimers()
		fetchPage.mockReset()
		fetchPage.mockImplementation(async () => ({
			kind: 'ok',
			page: chatPageFactory.build({ nextCursor: 'next', waitMs: 5000 }),
		}))
	})

	afterEach(() => {
		jest.useRealTimers()
	})

	it('asks again with the next cursor once the wait is over, and adds the new lines', async () => {
		const [first, second] = chatMessageFactory.buildList(2)

		fetchPage
			.mockResolvedValueOnce({
				kind: 'ok',
				page: { items: [first], nextCursor: 'second', waitMs: 5000 },
			})
			.mockResolvedValueOnce({
				kind: 'ok',
				page: { items: [first, second], nextCursor: 'third', waitMs: 5000 },
			})

		const chat = open()

		expect(chat.status).toBe('waiting')
		await advance(0)
		expect(chat.lines).toEqual([first])
		await advance(4999)
		expect(cursors()).toEqual(['first'])
		await advance(1)
		expect(cursors()).toEqual(['first', 'second'])
		expect(chat.lines).toEqual([first, second])
	})

	it('asks for nothing while inactive, and keeps to the wait when it is back', async () => {
		const chat = open()

		await advance(0)
		chat.setActive(false)
		await advance(3000)
		chat.setActive(true)
		await advance(1999)
		expect(cursors()).toEqual(['first'])
		await advance(1)
		expect(cursors()).toEqual(['first', 'next'])

		chat.setActive(false)
		await advance(600_000)
		expect(fetchPage).toHaveBeenCalledTimes(2)
	})

	it('opens anew after a long time away, without the lines deleted meanwhile', async () => {
		const [deleted, kept, added] = chatMessageFactory.buildList(3)

		fetchPage
			.mockResolvedValueOnce({
				kind: 'ok',
				page: chatPageFactory.build({ items: [deleted, kept] }),
			})
			.mockResolvedValueOnce({ kind: 'ok', page: chatPageFactory.build({ items: [kept, added] }) })

		const chat = open()

		await advance(0)
		chat.setActive(false)
		await advance(61_000)
		chat.setActive(true)
		expect(chat.lines).toEqual([deleted, kept])
		await advance(0)
		expect(cursors()).toEqual(['first', 'first'])
		expect(chat.lines).toEqual([kept, added])
	})

	it('cancels the request in flight and ignores its answer', async () => {
		const answer = Promise.withResolvers<ChatResult>()
		fetchPage.mockReturnValueOnce(answer.promise)

		const chat = open()

		await advance(0)
		chat.setActive(false)
		expect(fetchPage.mock.calls[0]?.[1].signal.aborted).toBe(true)

		answer.resolve({
			kind: 'ok',
			page: chatPageFactory.build({ items: chatMessageFactory.buildList(1) }),
		})
		await advance(600_000)
		expect(chat.lines).toEqual([])
		expect(fetchPage).toHaveBeenCalledTimes(1)
	})

	it('keeps to Retry-After with the same cursor, whatever the viewer does', async () => {
		fetchPage.mockResolvedValueOnce({ kind: 'busy', retryAfter: 30 })

		const chat = open()

		await advance(0)
		expect(chat.status).toBe('busy')
		chat.setActive(false)
		chat.setActive(true)
		await advance(29_999)
		expect(fetchPage).toHaveBeenCalledTimes(1)
		await advance(1)
		expect(cursors()).toEqual(['first', 'first'])
		expect(chat.status).toBe('ready')
	})

	it('waits longer after every failure, and starts from the first cursor', async () => {
		const chat = open()

		await advance(0)
		fetchPage.mockResolvedValue({ kind: 'failed' })
		await advance(5000)
		expect(chat.status).toBe('error')
		await advance(5000)
		expect(cursors()).toEqual(['first', 'next', 'first'])
		await advance(9999)
		expect(fetchPage).toHaveBeenCalledTimes(3)
		await advance(1)
		expect(fetchPage).toHaveBeenCalledTimes(4)
	})

	it('keeps its lines through a failure, and replaces them once it is back', async () => {
		const [deleted, kept] = chatMessageFactory.buildList(2)

		fetchPage
			.mockResolvedValueOnce({
				kind: 'ok',
				page: chatPageFactory.build({ items: [deleted, kept] }),
			})
			.mockResolvedValueOnce({ kind: 'failed' })
			.mockResolvedValueOnce({ kind: 'ok', page: chatPageFactory.build({ items: [kept] }) })

		const chat = open()

		await advance(0)
		await advance(5000)
		expect(chat.status).toBe('error')
		expect(chat.lines).toEqual([deleted, kept])
		await advance(5000)
		expect(chat.lines).toEqual([kept])
	})

	it('stops when the chat is over', async () => {
		fetchPage.mockResolvedValueOnce({
			kind: 'ok',
			page: chatPageFactory.build({ nextCursor: null }),
		})

		const chat = open()

		await advance(0)
		expect(chat.status).toBe('ended')
		await advance(600_000)
		expect(fetchPage).toHaveBeenCalledTimes(1)
	})
})
