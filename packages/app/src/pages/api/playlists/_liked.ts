import { invalidateRecommendationPool } from '#/features/feed/server/feed'
import type { PlaylistWrite } from '#/features/library/server/library'
import type { User } from '#/server/user'

/**
 * A write to the videos of `LL` changes a like, and likes seed the recommendations, so the pool is
 * rebuilt, as after a rating. It is called from the routes because the feed feature owns the pool
 * and the library feature may not import it.
 */
export function likedPlaylistChanged({ playlist }: PlaylistWrite, user: User): void {
	if (playlist.kind === 'liked') {
		invalidateRecommendationPool(user.id)
	}
}
