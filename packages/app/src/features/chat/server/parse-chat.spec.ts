import { describe, expect, it } from 'bun:test'

import replayResponse from '#tests/fixtures/live-chat/get-live-chat-replay.json'
import liveResponse from '#tests/fixtures/live-chat/get-live-chat.json'

import { clampWait, parseChat } from './parse-chat'

function author(index: number) {
	return {
		channelId: `UCviewer000000000000000${index}`,
		name: `@viewer-${index}`,
		avatarUrl: `https://yt4.ggpht.com/viewer-${index}=s64-c-k-c0x00ffffff-no-rj`,
	}
}

const wave = { text: ':_wave:', emojiUrl: 'https://yt3.ggpht.com/wave-emoji=w48-h48-c-k-nd' }

describe('parseChat', () => {
	it('reads the messages, Super Chats and removals of a live chat', () => {
		expect(parseChat(liveResponse, false)).toEqual({
			items: [
				{
					kind: 'message',
					id: 'text-1',
					author: author(1),
					runs: [{ text: 'Hello ' }, wave, { text: ' everyone ' }, { text: '😄' }],
					amount: null,
					offsetMs: null,
				},
				{
					kind: 'message',
					id: 'paid-1',
					author: author(2),
					runs: [{ text: 'Great stream' }],
					amount: '$10.00',
					offsetMs: null,
				},
				{ kind: 'removal', messageId: 'text-0', channelId: null, offsetMs: null },
				{
					kind: 'removal',
					messageId: null,
					channelId: 'UCviewer0000000000000009',
					offsetMs: null,
				},
				{ kind: 'removal', messageId: 'held-1', channelId: null, offsetMs: null },
				{
					kind: 'message',
					id: 'held-1',
					author: author(4),
					runs: [{ text: 'Approved' }],
					amount: null,
					offsetMs: null,
				},
			],
			nextToken: '0ofMyAObAhpeQ2lr%3D',
			waitMs: 10_000,
		})
	})

	it('reads a replay with the offset of every item, and the next page rather than the seek token', () => {
		const { items, nextToken } = parseChat(replayResponse, true)

		expect(nextToken).toBe('op2w0wR9Gl5DaWtx%3D')
		expect(items).toMatchObject([
			{ kind: 'message', id: 'text-1', runs: [{ text: 'Liftoff ' }, wave], offsetMs: 77_411 },
			{ kind: 'message', id: 'paid-1', amount: '$10.00', offsetMs: 81_012 },
			{ kind: 'removal', messageId: 'text-1', channelId: null, offsetMs: 83_000 },
			{
				kind: 'removal',
				messageId: null,
				channelId: 'UCviewer0000000000000002',
				offsetMs: 84_000,
			},
		])
	})

	it('is over when the response has nothing to go on with', () => {
		expect(parseChat({}, false)).toMatchObject({ items: [], nextToken: null })
	})

	it.each([
		[0, 1000],
		[5000, 5000],
		[60_000, 20_000],
		[undefined, 5000],
		['soon', 5000],
	])('waits for %p as %p ms', (timeoutMs, expected) => {
		expect(clampWait(timeoutMs)).toBe(expected)
	})
})
