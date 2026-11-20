import type { NativeComment, NativeComments } from '../shared/comments'
import type { CommentSort, CommentsRequest, CommentsResult } from './comments-api'

export type FetchPage = (videoId: string, request: CommentsRequest) => Promise<CommentsResult>

export type ListStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'disabled' | 'error' | 'busy'

export type MoreStatus = 'idle' | 'loading' | 'error' | 'busy'

/**
 * One comment's replies. `continuation` is the next page to fetch; until the first page has
 * arrived it is the comment's own `repliesCursor`, so a failed first load retries from it.
 * While another page loads, `status` is `loading` and `replies` stays on screen.
 */
export interface Thread {
	open: boolean
	status: 'loading' | 'ready' | 'error' | 'busy'
	replies: NativeComment[]
	continuation: string | null
	retryAfter: number | null
}

/** A thread exists only once it has been opened. */
export type Threads = Partial<Record<string, Thread>>

export interface State {
	sort: CommentSort
	status: ListStatus
	commentCount: number | null
	comments: NativeComment[]
	continuation: string | null
	more: MoreStatus
	retryAfter: number | null
	threads: Threads
}

/** A refresh between two page loads can shift the list, so a later page may repeat a comment. */
export function appendNew(existing: NativeComment[], incoming: NativeComment[]): NativeComment[] {
	const seen = new Set(existing.map((comment) => comment.id))
	const added: NativeComment[] = []

	for (const comment of incoming) {
		if (!seen.has(comment.id)) {
			seen.add(comment.id)
			added.push(comment)
		}
	}

	return [...existing, ...added]
}

export function firstPageStatus(page: NativeComments): ListStatus {
	if (page.commentsDisabled) {
		return 'disabled'
	}

	return page.comments.length === 0 ? 'empty' : 'ready'
}

export function waitOf(result: Exclude<CommentsResult, { kind: 'ok' | 'aborted' }>): number | null {
	return result.kind === 'busy' ? result.retryAfter : null
}

export type MessageStatus = 'empty' | 'disabled' | 'error' | 'busy'

/** The states that replace the list with a message; null while there is a list (or its skeletons) to show. */
export function messageStatus(status: ListStatus): MessageStatus | null {
	if (status === 'empty' || status === 'disabled' || status === 'error' || status === 'busy') {
		return status
	}

	return null
}
