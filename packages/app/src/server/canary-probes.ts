import { type } from 'arktype'

import {
	anyPositive,
	assertSchema,
	channelId,
	nonEmpty,
	nonNegativeNumber,
	positiveNumber,
	registerProbe,
	SAMPLES,
	videoId,
} from './canary'
import { fetchRelatedVideos } from './video'

const lockups = type({
	id: videoId,
	channelId,
	title: nonEmpty,
	uploadedAt: positiveNumber,
	views: nonNegativeNumber,
	durationSeconds: 'number | null',
})
	.array()
	.atLeastLength(3)
	.narrow(
		(videos, ctx) =>
			anyPositive(videos.map((video) => video.durationSeconds)) ||
			ctx.mustBe('a list with a parsed duration'),
	)

registerProbe('lockups', async () => {
	assertSchema(lockups, await fetchRelatedVideos(SAMPLES.video))
})
