import { describe, expect, it } from 'bun:test'

import { chatMessageFactory } from '#tests/factories/chat'

import { addItems, MAX_LINES } from './chat-lines'

describe('addItems', () => {
	it('adds a message once', () => {
		const [first, second] = chatMessageFactory.buildList(2)

		expect(addItems([first], [first, second, second])).toEqual([first, second])
	})

	it('removes a deleted message, and every message of a removed author', () => {
		const [first, second, third] = chatMessageFactory.buildList(3)
		const again = chatMessageFactory.build({ author: second.author })

		expect(
			addItems(
				[first, second, third, again],
				[
					{ kind: 'removal', messageId: first.id, channelId: null, offsetMs: null },
					{
						kind: 'removal',
						messageId: null,
						channelId: second.author.channelId,
						offsetMs: null,
					},
				],
			),
		).toEqual([third])
	})

	it('keeps the last lines only', () => {
		const messages = chatMessageFactory.buildList(MAX_LINES + 5)

		expect(addItems(messages.slice(0, 10), messages.slice(10))).toEqual(messages.slice(5))
	})
})
