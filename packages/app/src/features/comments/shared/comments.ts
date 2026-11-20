/* The comments API types. Plain interfaces, so the web client can type-import them. */

/** One styled piece of a comment body: plain text, a link, or a `0:42` timestamp that seeks. */
export interface CommentRun {
	text: string
	/** An absolute http(s) URL or a `/watch…` path from the run's endpoint. */
	url?: string
	/** The second a timestamp run seeks to, for a link back into the same video. */
	startSeconds?: number
}

export interface NativeComment {
	id: string
	author: {
		channelId: string
		/** The handle without the `@`, null when the author link is not a handle one. */
		handle: string | null
		name: string
		/** A signed 176 px `/ggpht/` URL, null without an avatar. */
		avatarUrl: string | null
		isVerified: boolean
	}
	isChannelOwner: boolean
	isPinned: boolean
	isHearted: boolean
	isMember: boolean
	/** The plain body, '' when empty. */
	text: string
	/** The body split at links and timestamps; the texts joined are `text`. */
	runs: CommentRun[]
	/** YouTube's relative text such as "2 years ago", without its "(edited)" marker. */
	publishedText: string
	/** ISO time decoded from `publishedText`: approximate, null when the text is not decodable. */
	published: string | null
	isEdited: boolean
	likeCount: number
	replyCount: number
	/** Pass as `cursor` to fetch this comment's replies, null without any to fetch. */
	repliesCursor: string | null
}

export interface NativeComments {
	/** True when YouTube turned comments off for the video. */
	commentsDisabled: boolean
	/** YouTube's header count on a first page, null on later and replies pages. */
	commentCount: number | null
	comments: NativeComment[]
	/** Pass as `cursor` for the next page of this list, whether top-level comments or replies; null on the last. */
	nextCursor: string | null
}

/** The watch page teaser, read from the store without a YouTube call. */
export interface NativeCommentsSummary {
	/** YouTube's header count, null when unknown. */
	count: number | null
	disabled: boolean
	/** The first top comment, null without one. */
	preview: NativeComment | null
}
