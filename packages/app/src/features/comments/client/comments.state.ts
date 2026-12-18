import { reactive } from '@sousvide/ui/reactive'

import type { NativeComment, NativeCommentsSummary } from '../shared/comments'
import { fetchComments, type CommentSort } from './comments-api'
import {
	appendNew,
	firstPageStatus,
	waitOf,
	type FetchPage,
	type ListStatus,
	type MoreStatus,
	type State,
	type Thread,
	type Threads,
} from './comments-list'

/**
 * The comment list of one watch page: the top-level pages, the sort and every opened reply thread.
 * Fields are replaced rather than mutated so the per-key subscribers of `reactive` fire. Every
 * response is checked against `#generation`, which a sort switch bumps, so a late answer for the
 * old list never lands in the new one. The same switch aborts every request in flight, which frees
 * the connection and the rate-limit budget.
 * A teaser that already says the list is empty or turned off sets that state up front, so no
 * request is made.
 */
export class CommentsState {
	readonly #videoId: string

	readonly #fetchPage: FetchPage

	#generation = 0

	#controller = new AbortController()

	readonly #s = reactive<State>({
		sort: 'top',
		status: 'idle',
		commentCount: null,
		comments: [],
		continuation: null,
		more: 'idle',
		retryAfter: null,
		threads: {},
	})

	public constructor({
		videoId,
		summary = null,
		fetchPage = fetchComments,
	}: {
		videoId: string
		summary?: NativeCommentsSummary | null
		fetchPage?: FetchPage
	}) {
		this.#videoId = videoId
		this.#fetchPage = fetchPage

		if (summary?.disabled === true) {
			this.#s.status = 'disabled'
		} else if (summary?.count === 0) {
			this.#s.status = 'empty'
		}

		this.#s.commentCount = summary?.count ?? null
	}

	public get sort(): CommentSort {
		return this.#s.sort
	}

	public get status(): ListStatus {
		return this.#s.status
	}

	public get commentCount(): number | null {
		return this.#s.commentCount
	}

	public get comments(): NativeComment[] {
		return this.#s.comments
	}

	public get continuation(): string | null {
		return this.#s.continuation
	}

	public get more(): MoreStatus {
		return this.#s.more
	}

	/** The latest busy wait in seconds, for the countdown beside Try again. */
	public get retryAfter(): number | null {
		return this.#s.retryAfter
	}

	public get threads(): Threads {
		return this.#s.threads
	}

	/** Cancels everything in flight and drops late answers, for a page that is going away. */
	public dispose(): void {
		this.#generation += 1
		this.#controller.abort()
	}

	/** Loads the first page once; later calls do nothing until a sort switch resets the list. */
	public async load(): Promise<void> {
		if (this.#s.status === 'idle') {
			await this.#loadFirstPage()
		}
	}

	public async setSort(sort: CommentSort): Promise<void> {
		if (sort === this.#s.sort) {
			return
		}

		this.#generation += 1
		this.#controller.abort()
		this.#controller = new AbortController()
		this.#s.sort = sort
		this.#s.status = 'idle'
		this.#s.comments = []
		this.#s.continuation = null
		this.#s.more = 'idle'
		this.#s.retryAfter = null
		this.#s.threads = {}

		await this.load()
	}

	public async loadMore(): Promise<void> {
		if (this.#s.status === 'ready' && this.#s.more === 'idle' && this.#s.continuation !== null) {
			await this.#loadNextPage(this.#s.continuation)
		}
	}

	/** Re-runs whichever top-level request failed. */
	public async retry(): Promise<void> {
		if (this.#s.status === 'error' || this.#s.status === 'busy') {
			await this.#loadFirstPage()
		} else if (
			(this.#s.more === 'error' || this.#s.more === 'busy') &&
			this.#s.continuation !== null
		) {
			await this.#loadNextPage(this.#s.continuation)
		}
	}

	/** Opens or closes a thread. Its replies load on the first open and are kept after a close. */
	public async toggleReplies(id: string): Promise<void> {
		const thread = this.#s.threads[id]

		if (thread) {
			this.#patchThread(id, { open: !thread.open })

			return
		}

		const seed = this.#s.comments.find((comment) => comment.id === id)?.repliesCursor

		if (seed === undefined || seed === null) {
			return
		}

		this.#s.threads = {
			...this.#s.threads,
			[id]: { open: true, status: 'loading', replies: [], continuation: seed, retryAfter: null },
		}

		await this.#loadReplies(id, seed)
	}

	public async loadMoreReplies(id: string): Promise<void> {
		const thread = this.#s.threads[id]

		if (thread?.status === 'ready' && thread.continuation !== null) {
			this.#patchThread(id, { status: 'loading' })
			await this.#loadReplies(id, thread.continuation)
		}
	}

	public async retryReplies(id: string): Promise<void> {
		const thread = this.#s.threads[id]

		if ((thread?.status === 'error' || thread?.status === 'busy') && thread.continuation !== null) {
			this.#patchThread(id, { status: 'loading' })
			await this.#loadReplies(id, thread.continuation)
		}
	}

	async #loadFirstPage(): Promise<void> {
		const generation = this.#generation
		this.#s.status = 'loading'

		const result = await this.#fetchPage(this.#videoId, {
			sort: this.#s.sort,
			continuation: null,
			signal: this.#controller.signal,
		})

		if (generation !== this.#generation) {
			return
		}

		if (result.kind === 'aborted') {
			return
		}

		if (result.kind !== 'ok') {
			this.#s.status = result.kind === 'busy' ? 'busy' : 'error'
			this.#s.retryAfter = waitOf(result)

			return
		}

		const { page } = result
		this.#s.commentCount = page.commentCount
		this.#s.comments = appendNew([], page.comments)
		this.#s.continuation = page.nextCursor
		this.#s.retryAfter = null
		this.#s.status = firstPageStatus(page)
	}

	async #loadNextPage(continuation: string): Promise<void> {
		const generation = this.#generation
		this.#s.more = 'loading'

		const result = await this.#fetchPage(this.#videoId, {
			sort: this.#s.sort,
			continuation,
			signal: this.#controller.signal,
		})

		if (generation !== this.#generation) {
			return
		}

		if (result.kind === 'aborted') {
			return
		}

		if (result.kind !== 'ok') {
			this.#s.more = result.kind === 'busy' ? 'busy' : 'error'
			this.#s.retryAfter = waitOf(result)

			return
		}

		this.#s.comments = appendNew(this.#s.comments, result.page.comments)
		this.#s.continuation = result.page.nextCursor
		this.#s.retryAfter = null
		this.#s.more = 'idle'
	}

	async #loadReplies(id: string, continuation: string): Promise<void> {
		const generation = this.#generation

		const result = await this.#fetchPage(this.#videoId, {
			sort: this.#s.sort,
			continuation,
			signal: this.#controller.signal,
		})

		const thread = this.#s.threads[id]

		if (generation !== this.#generation || !thread) {
			return
		}

		if (result.kind === 'aborted') {
			return
		}

		if (result.kind !== 'ok') {
			this.#patchThread(id, {
				status: result.kind === 'busy' ? 'busy' : 'error',
				retryAfter: waitOf(result),
			})

			return
		}

		this.#patchThread(id, {
			status: 'ready',
			replies: appendNew(thread.replies, result.page.comments),
			continuation: result.page.nextCursor,
			retryAfter: null,
		})
	}

	#patchThread(id: string, patch: Partial<Thread>): void {
		const thread = this.#s.threads[id]

		if (thread) {
			this.#s.threads = { ...this.#s.threads, [id]: { ...thread, ...patch } }
		}
	}
}
