import { chatMessageFactory } from '#tests/factories/chat'

import type { ChatResult } from './chat-api'
import type { ReplayChat } from './replay-chat'

/** One message every five seconds, and ten to a page: `first` opens at the asked time, `<ms>` goes on from there. */
const EVERY_MS = 5000

const PAGE_MS = 50_000

export function pageFrom(startMs: number): ChatResult {
	const items = Array.from({ length: PAGE_MS / EVERY_MS }, (_, index) => {
		const offsetMs = startMs + index * EVERY_MS

		return chatMessageFactory.build({ id: `at-${offsetMs / 1000}`, offsetMs })
	})

	return { kind: 'ok', page: { items, nextCursor: `${startMs + PAGE_MS}`, waitMs: 5000 } }
}

/** Reports the player's time at normal speed, and lets the requests that follow from it finish. */
export async function follow(chat: ReplayChat, seconds: number, paused = false): Promise<void> {
	await report(chat, { seconds, paused, rate: 1 })
}

export async function report(
	chat: ReplayChat,
	playhead: Parameters<ReplayChat['follow']>[0],
): Promise<void> {
	chat.follow(playhead)

	for (let turn = 0; turn < 10; turn += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- Lets the chain of promises run out.
		await Promise.resolve()
	}
}

export function shown(chat: ReplayChat): string[] {
	return chat.lines.map(({ id }) => id)
}
