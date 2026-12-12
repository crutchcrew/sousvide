import { Factory } from 'fishery'

import type { PlayerResponse, RecommendedVideo } from '#/server/video-document-types'

export const documentPlayerFactory = Factory.define<PlayerResponse>(() => ({
	playabilityStatus: { status: 'OK' },
	videoDetails: {
		videoId: 'wjZofJX0v4M',
		title: 'Transformers',
		author: 'Science',
		channelId: 'UC0000000000000000000000',
		lengthSeconds: '60',
		viewCount: '1234',
		keywords: ['science'],
		allowRatings: true,
	},
	microformat: {
		playerMicroformatRenderer: {
			publishDate: '2026-01-01',
			category: 'Education',
			availableCountries: ['US', 'GB'],
			isFamilySafe: true,
		},
	},
	streamingData: {
		adaptiveFormats: [
			{
				itag: 137,
				mimeType: 'video/mp4; codecs="avc1.640028"',
				url: 'https://rr1.googlevideo.com/videoplayback?itag=137&id=abc&sig=xyz&expire=2000000000',
				width: 1920,
				height: 1080,
				bitrate: 2_000_000,
			},
		],
	},
	captions: {
		playerCaptionsTracklistRenderer: {
			captionTracks: [
				{
					baseUrl: 'https://www.youtube.com/api/timedtext?v=wjZofJX0v4M',
					name: { simpleText: 'English' },
					languageCode: 'en',
				},
			],
		},
	},
}))

export const recommendedVideoFactory = Factory.define<RecommendedVideo>(({ sequence }) => ({
	videoId: `${sequence}`.padStart(11, '0'),
	title: `Recommended ${sequence}`,
	author: `Author ${sequence}`,
	authorId: `UC${`${sequence}`.padStart(22, '0')}`,
	authorVerified: false,
	authorThumbnail: '',
	lengthSeconds: 60,
	viewCountText: '1 view',
	published: null,
	publishedText: '',
}))
