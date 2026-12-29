import { reactive } from '@sousvide/ui/reactive'

import type { ChatMessage, ChatPage } from '../shared/chat'
import { fetchChat, type FetchChat } from './chat-api'

/**
 * `waiting` until the first page is in. `busy` and `error` keep the lines and are tried again without
 * being asked. `ended`: a live chat is over.
 */
export type ChatStatus = 'waiting' | 'ready' | 'busy' | 'error' | 'ended'

export interface ChatFeedOptions {
	videoId: string
	/** The first page's cursor. It stays good, so a chat can start again from it. */
	cursor: string
	fetchPage?: FetchChat
}

/** Two requests are never closer than this, however often the card is folded or the tab hidden. */
const MIN_GAP_MS = 1000

const FIRST_BACKOFF_MS = 5000

const MAX_BACKOFF_MS = 60_000

/**
 * What the live chat and the replay share: one request at a time, none before `nextAt`, each with a
 * growing wait after a failure, and all of it dropped while the chat isn't `active`. Fields are
 * replaced rather than mutated so the per-key subscribers of `reactive` fire.
 */
export abstract class ChatFeed {
	protected readonly firstCursor: string

	/** Null once there is nothing more to ask for. */
	protected cursor: string | null

	/** Unix milliseconds before which nothing is asked. */
	protected nextAt = 0

	protected active = false

	readonly #videoId: string

	readonly #fetchPage: FetchChat

	#controller: AbortController | null = null

	#failures = 0

	readonly #s = reactive<{ lines: ChatMessage[]; status: ChatStatus }>({
		lines: [],
		status: 'waiting',
	})

	public constructor({ videoId, cursor, fetchPage = fetchChat }: ChatFeedOptions) {
		this.#videoId = videoId
		this.#fetchPage = fetchPage
		this.firstCursor = cursor
		this.cursor = cursor
	}

	public get lines(): ChatMessage[] {
		return this.#s.lines
	}

	public get status(): ChatStatus {
		return this.#s.status
	}

	protected get loading(): boolean {
		return this.#controller !== null
	}

	/** Whether anyone can see the chat. While nobody does, nothing is asked for and nothing is in flight. */
	public setActive(active: boolean): void {
		if (active === this.active) {
			return
		}

		this.active = active

		if (active) {
			this.resumed()
		} else {
			this.cancel()
		}
	}

	protected setLines(lines: ChatMessage[]): void {
		this.#s.lines = lines
	}

	/** Drops the request in flight; its answer is ignored. */
	protected cancel(): void {
		this.#controller?.abort()
		this.#controller = null
	}

	protected async load(timeMs: number | null): Promise<void> {
		if (this.cursor === null || this.loading) {
			return
		}

		const controller = new AbortController()
		this.#controller = controller
		this.nextAt = Date.now() + MIN_GAP_MS

		const { cursor } = this

		const result = await this.#fetchPage(this.#videoId, {
			cursor,
			timeMs,
			signal: controller.signal,
		})

		if (this.#controller !== controller) {
			return
		}

		this.#controller = null

		if (result.kind === 'ok') {
			this.#failures = 0
			this.cursor = result.page.nextCursor
			this.#s.status = 'ready'
			this.received(result.page, cursor === this.firstCursor, timeMs)
		} else {
			const backoff = Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * 2 ** this.#failures)

			this.#failures += 1
			this.nextAt = Date.now() + (result.kind === 'busy' ? result.retryAfter * 1000 : backoff)
			this.#s.status = result.kind === 'busy' ? 'busy' : 'error'

			/* The token may be what failed, and the first one doesn't expire. */
			if (result.kind === 'failed') {
				this.cursor = this.firstCursor
			}
		}

		this.settled()
	}

	protected end(): void {
		this.#s.status = 'ended'
	}

	/** Back on screen. */
	protected abstract resumed(): void

	/**
	 * A page is in; `cursor` is already the next one's. `nextAt` is still the least gap after this one:
	 * how long to wait is up to the chat. An `anew` page came from the first cursor, so messages may
	 * have been deleted between it and the lines on screen without a removal in any page. `timeMs` is
	 * the time it was asked for.
	 */
	protected abstract received(page: ChatPage, anew: boolean, timeMs: number | null): void

	/** A request is over, whichever way, and another may follow. */
	protected abstract settled(): void
}
