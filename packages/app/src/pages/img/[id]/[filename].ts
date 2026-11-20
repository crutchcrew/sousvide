import type { APIRoute } from 'astro'

import { getThumbnailUrl, proxyImage } from '../../../server/image'
import { isThumbnailFile, isVideoId } from '../../../server/youtube'

/**
 * Video thumbnail proxy for i.ytimg.com.
 */
// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
export const GET: APIRoute<never, { id: string; filename: string }> = ({ params }) => {
	const { id, filename } = params

	if (!isVideoId(id) || !isThumbnailFile(filename)) {
		return new Response(null, { status: 400 })
	}

	return proxyImage(getThumbnailUrl({ id, filename }))
}
