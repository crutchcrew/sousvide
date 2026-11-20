import type { CommentsRequest, CommentsResult } from '#/features/comments/client/comments-api'

interface DeferredPages {
	/** What each call asked for, without its abort signal. */
	requests: CommentsRequest[]
	signals: (AbortSignal | undefined)[]
	settle: (call: number, result: CommentsResult) => void
	fetchPage: (videoId: string, request: CommentsRequest) => Promise<CommentsResult>
}

/**
 * A comments `fetchPage` whose calls stay pending until the spec settles them by call number, in
 * any order, so a spec can make a late answer arrive after a newer request.
 */
export function deferredPages(): DeferredPages {
	const requests: CommentsRequest[] = []
	const signals: (AbortSignal | undefined)[] = []
	const settlers: ((result: CommentsResult) => void)[] = []

	return {
		requests,
		signals,
		settle: (call, result) => {
			settlers[call]?.(result)
		},
		fetchPage: async (_videoId: string, request: CommentsRequest) => {
			const { signal, ...asked } = request
			requests.push(asked)
			signals.push(signal)

			const result = await new Promise<CommentsResult>((resolve) => {
				settlers.push(resolve)
			})

			return result
		},
	}
}
