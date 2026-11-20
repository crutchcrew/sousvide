// Startup only: `src/jobs.ts` imports this so a fresh watch-data fetch queues the video's comments.
// Kept apart from the queue so unit tests that call `getVideoInfo` never start an import.

import { onVideoFetched } from '#/server/video-fetched'

import { queueFetchedVideo } from './import-queue'

onVideoFetched((video) => {
	queueFetchedVideo(video)
})
