import type { ChatItem, ChatMessage } from '../shared/chat'

/** How many messages stay on screen. */
export const MAX_LINES = 200

/**
 * The messages on screen after `items`: new ones at the end, once each, without the ones taken back,
 * and no more than the last `MAX_LINES`.
 */
export function addItems(lines: ChatMessage[], items: ChatItem[]): ChatMessage[] {
	const byId = new Map(lines.map((line) => [line.id, line]))

	for (const item of items) {
		if (item.kind === 'message') {
			if (!byId.has(item.id)) {
				byId.set(item.id, item)
			}
		} else {
			for (const [id, { author }] of byId) {
				if (id === item.messageId || author.channelId === item.channelId) {
					byId.delete(id)
				}
			}
		}
	}

	return [...byId.values()].slice(-MAX_LINES)
}
