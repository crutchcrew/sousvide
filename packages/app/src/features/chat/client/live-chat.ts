import type { ChatPage } from '../shared/chat'
import { ChatFeed } from './chat-feed'
import { addItems } from './chat-lines'

/** After this long away the missed messages aren't worth catching up on: the chat opens anew. */
const STALE_MS = 60_000

/** The chat of a stream in progress: asks for what is new each time YouTube's wait is over. */
export class LiveChat extends ChatFeed {
	#timer: ReturnType<typeof setTimeout> | undefined

	#receivedAt = 0

	protected resumed(): void {
		if (this.cursor !== null && Date.now() - this.#receivedAt > STALE_MS) {
			this.cursor = this.firstCursor
		}

		this.settled()
	}

	protected override cancel(): void {
		clearTimeout(this.#timer)
		super.cancel()
	}

	protected received({ items, nextCursor, waitMs }: ChatPage, anew: boolean): void {
		this.#receivedAt = Date.now()
		this.nextAt = this.#receivedAt + waitMs
		this.setLines(addItems(anew ? [] : this.lines, items))

		if (nextCursor === null) {
			this.end()
		}
	}

	protected settled(): void {
		if (this.cursor !== null) {
			this.#timer = setTimeout(
				() => {
					// oxlint-disable-next-line eslint/no-void -- `load` never rejects.
					void this.load(null)
				},
				Math.max(0, this.nextAt - Date.now()),
			)
		}
	}
}
