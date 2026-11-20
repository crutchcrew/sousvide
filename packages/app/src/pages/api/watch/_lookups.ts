import { nativeCommentsSummary } from '#/features/comments/server/comments.native'
import { getCommentsSummary } from '#/features/comments/server/store'
import type { NativeCommentsSummary } from '#/features/comments/shared/comments'
import { playlistsContaining } from '#/features/library/server/library'
import type { WatchLookups } from '#/features/player/server/watch-document'

/*
 * What the watch document takes from the library and the comments features. A feature never
 * imports another (`boundaries.ts`), so they meet here, for the route and for the watch page.
 */
export const watchLookups: WatchLookups<NativeCommentsSummary> = {
	playlists: playlistsContaining,
	/* The teaser comes from the store: null until a first import finished, and never a YouTube call. */
	comments(videoId, images) {
		const summary = getCommentsSummary(videoId)

		return summary === null ? null : nativeCommentsSummary(summary, images)
	},
}
