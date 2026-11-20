import type { postCommentsContract } from '#/server/invidious/contracts/post-comments'

import type { CommentsDocument } from './comments'
import { commentsJson } from './comments.invidious'

/* Upstream's `parse_youtube` with `is_post`: the comments document, with `postId` where a video's has `videoId`. */
export function postCommentsJson(
	document: CommentsDocument,
	origin: string,
): typeof postCommentsContract.infer {
	const json = commentsJson(document, origin)

	if (!('videoId' in json)) {
		return json
	}

	const { videoId, ...rest } = json

	return { postId: videoId, ...rest }
}
