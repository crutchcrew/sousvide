import { answer } from './offline-youtube'
/* Preloaded like `offline-youtube.ts`, whose answers it takes, with one of the videos live. */
import { LIVE_VIDEO } from './sleep-timer-videos'

async function answerWithLive(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const request = new Request(input, init)
	const body = await request.text()
	const response = answer(new URL(request.url), body)

	if (!request.url.includes('/youtubei/v1/player') || !body.includes(LIVE_VIDEO)) {
		return response
	}

	// SAFETY: `answer` made this document itself.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	const document = (await response.json()) as { videoDetails: object }

	return Response.json({
		...document,
		videoDetails: { ...document.videoDetails, isLive: true, isLiveContent: true },
		// A stream is always looked up, never read from the database, and the channel comes from here.
		microformat: {
			playerMicroformatRenderer: {
				externalChannelId: 'UCSleepTimerE2eTest00000',
				ownerChannelName: 'Offline channel',
				ownerProfileUrl: 'http://www.youtube.com/@offline',
			},
		},
	})
}

globalThis.fetch = Object.assign(answerWithLive, { preconnect: fetch.preconnect })
