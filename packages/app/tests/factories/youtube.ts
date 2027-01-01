// oxlint-disable eslint/max-lines

import { Factory } from 'fishery'
import { Parser, YT } from 'youtubei.js'

interface YoutubeLockupParams {
	id?: string
	title?: string
	contentType?: 'VIDEO' | 'STATION' | 'PLAYLIST' | 'SHORT' | 'ALBUM' | 'PODCAST' | 'SHOW' | 'COURSE'
	durationText?: string | null
	live?: boolean
	metadataParts?: string[]
	metadataUrls?: (string | undefined)[]
	metadataBrowseEndpoints?: { browseId?: string; canonicalBaseUrl?: string }[]
	thumbnailUrls?: string[]
	collectionThumbnail?: boolean
	firstVideoId?: string
	membersOnly?: boolean
}

function lockupMetadataText(
	content: string,
	url: string | undefined,
	browseEndpoint?: { browseId?: string; canonicalBaseUrl?: string },
) {
	return {
		content,
		commandRuns:
			url === undefined && browseEndpoint === undefined
				? []
				: [
						{
							startIndex: 0,
							length: content.length,
							onTap: {
								innertubeCommand: {
									commandMetadata: { webCommandMetadata: { url } },
									browseEndpoint: browseEndpoint ?? {},
								},
							},
						},
					],
	}
}

// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
export const youtubeLockupFactory = Factory.define<Record<string, unknown>, YoutubeLockupParams>(
	({ sequence, transientParams }) => {
		const id = transientParams.id ?? `${sequence}`.padStart(11, '0')
		const title = transientParams.title ?? `Video ${sequence}`

		if (transientParams.contentType === 'SHORT') {
			return {
				shortsLockupViewModel: {
					accessibilityText: `${title}, 2.8 million views - play Short`,
					onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id } } },
					overlayMetadata: { primaryText: { content: title } },
				},
			}
		}

		const badges = [
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			...(transientParams.durationText
				? [
						{
							thumbnailBadgeViewModel: {
								text: transientParams.durationText,
								badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
							},
						},
					]
				: []),
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			...(transientParams.live
				? [
						{
							thumbnailBadgeViewModel: {
								text: 'LIVE',
								badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
							},
						},
					]
				: []),
		]

		// oxlint-disable-next-line typescript/strict-boolean-expressions, anti-slop/no-unsafe-dictionary-type
		const rows: Record<string, unknown>[] = transientParams.metadataParts?.length
			? [
					{
						metadataParts: transientParams.metadataParts.map((text, index) => ({
							text: lockupMetadataText(
								text,
								transientParams.metadataUrls?.[index],
								transientParams.metadataBrowseEndpoints?.[index],
							),
						})),
					},
				]
			: []

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (transientParams.membersOnly) {
			rows.push({
				badges: [
					{
						badgeViewModel: {
							badgeText: 'Members only',
							badgeStyle: 'BADGE_MEMBERS_ONLY',
							iconName: 'SPONSORSHIP_STAR',
						},
					},
				],
			})
		}

		const thumbnail = {
			thumbnailViewModel: {
				image: {
					sources: (transientParams.thumbnailUrls ?? []).map((url) => ({
						url,
						width: 480,
						height: 360,
					})),
				},
				overlays: badges.length > 0 ? [{ thumbnailBottomOverlayViewModel: { badges } }] : [],
			},
		}

		return {
			lockupViewModel: {
				contentId: id,
				contentType: `LOCKUP_CONTENT_TYPE_${transientParams.contentType ?? 'VIDEO'}`,
				rendererContext: {
					commandContext: {
						onTap: {
							innertubeCommand: { watchEndpoint: { videoId: transientParams.firstVideoId } },
						},
					},
				},
				contentImage:
					transientParams.collectionThumbnail === true
						? { collectionThumbnailViewModel: { primaryThumbnail: thumbnail } }
						: thumbnail,
				metadata: {
					lockupMetadataViewModel: {
						title: { content: title },
						metadata: { contentMetadataViewModel: { metadataRows: rows } },
					},
				},
			},
		}
	},
)

interface YoutubeSearchVideoParams {
	id?: string
	title?: string
	channelId?: string
	channelName?: string
	handle?: string
	published?: string
	duration?: string
	views?: string
	/** YouTube's unrounded count, sent next to the rounded one. */
	exactViews?: string
	/** Makes a collaboration video: the byline reads "<first channel> and N more" and opens a dialog. */
	collaborators?: YoutubeCollaborator[]
}

interface YoutubeCollaborator {
	id: string
	name: string
	handle: string
	avatarUrl?: string
}

function collaboratorItem(collaborator: YoutubeCollaborator) {
	return {
		listItemViewModel: {
			title: { content: collaborator.name },
			subtitle: { content: `@${collaborator.handle} • 1.2M subscribers` },
			leadingAccessory: {
				avatarViewModel: {
					image: {
						sources: [
							{ url: collaborator.avatarUrl ?? `https://yt3.ggpht.com/${collaborator.handle}` },
						],
					},
					avatarImageSize: 'AVATAR_SIZE_M',
				},
			},
			rendererContext: {
				commandContext: {
					onTap: {
						innertubeCommand: {
							commandMetadata: {
								webCommandMetadata: {
									url: `/@${collaborator.handle}`,
									webPageType: 'WEB_PAGE_TYPE_CHANNEL',
									apiUrl: '/youtubei/v1/browse',
								},
							},
							browseEndpoint: {
								browseId: collaborator.id,
								canonicalBaseUrl: `/@${collaborator.handle}`,
							},
						},
					},
				},
			},
		},
	}
}

/** The byline of a collaboration video: its only endpoint is the dialog listing the channels. */
function collaborationByline(collaborators: YoutubeCollaborator[]) {
	const [first] = collaborators
	const others = collaborators.length - 1

	return {
		runs: [
			{
				text: `${first.name} and ${others} more`,
				navigationEndpoint: {
					showDialogCommand: {
						panelLoadingStrategy: {
							inlineContent: {
								dialogViewModel: {
									customContent: {
										listViewModel: {
											listItems: collaborators.map((item) => collaboratorItem(item)),
										},
									},
								},
							},
						},
					},
				},
			},
		],
	}
}

export const youtubeSearchVideoFactory = Factory.define<
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
	Record<string, unknown>,
	YoutubeSearchVideoParams
>(({ sequence, transientParams }) => {
	const id = transientParams.id ?? `${sequence}`.padStart(11, '0')
	const channelId = transientParams.channelId ?? `UC${`${sequence}`.padStart(22, '0')}`
	const channelName = transientParams.channelName ?? `Channel ${sequence}`
	const handle = transientParams.handle ?? `channel${sequence}`

	const byline =
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		transientParams.collaborators?.length
			? collaborationByline(transientParams.collaborators)
			: {
					runs: [
						{
							text: channelName,
							navigationEndpoint: {
								commandMetadata: {
									webCommandMetadata: {
										url: `/@${handle}`,
										webPageType: 'WEB_PAGE_TYPE_CHANNEL',
										apiUrl: '/youtubei/v1/browse',
									},
								},
								browseEndpoint: {
									browseId: channelId,
									canonicalBaseUrl: `/@${handle}`,
								},
							},
						},
					],
				}

	return {
		videoRenderer: {
			videoId: id,
			title: { runs: [{ text: transientParams.title ?? `Video ${sequence}` }] },
			longBylineText: byline,
			shortBylineText: byline,
			ownerText: byline,
			thumbnail: {
				thumbnails: [
					{
						url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
						width: 336,
						height: 188,
					},
				],
			},
			publishedTimeText: { simpleText: transientParams.published ?? '6 days ago' },
			lengthText: { simpleText: transientParams.duration ?? '21:58' },
			// YouTube sends this overlay with every upload; youtubei.js 18.2+ reads a video without it as live.
			thumbnailOverlays: [
				{
					thumbnailOverlayTimeStatusRenderer: {
						text: { simpleText: transientParams.duration ?? '21:58' },
						style: 'DEFAULT',
					},
				},
			],
			...(transientParams.exactViews !== undefined && {
				viewCountText: { simpleText: transientParams.exactViews },
			}),
			shortViewCountText: { simpleText: transientParams.views ?? '1.2M views' },
		},
	}
})

interface YoutubeSearchChannelParams {
	id?: string
	title?: string
	handle?: string
	subscriberCount?: string
	avatarUrl?: string
}

export const youtubeSearchChannelFactory = Factory.define<
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
	Record<string, unknown>,
	YoutubeSearchChannelParams
>(({ sequence, transientParams }) => {
	const id = transientParams.id ?? `UC${`${sequence}`.padStart(22, '0')}`
	const title = transientParams.title ?? `Channel ${sequence}`
	const handle = transientParams.handle ?? `channel${sequence}`

	return {
		channelRenderer: {
			channelId: id,
			title: { simpleText: title },
			navigationEndpoint: {
				browseEndpoint: { browseId: id, canonicalBaseUrl: `/@${handle}` },
			},
			descriptionSnippet: { runs: [{ text: `${title} channel` }] },
			thumbnail: {
				thumbnails: [
					{
						url: transientParams.avatarUrl ?? `https://yt3.ggpht.com/${handle}`,
					},
				],
			},
			subscriberCountText: { simpleText: `@${handle}` },
			videoCountText: { simpleText: transientParams.subscriberCount ?? '16.9M subscribers' },
		},
	}
})

interface YoutubeBasicInfoParams {
	is_live?: boolean
	is_upcoming?: boolean
	is_live_content?: boolean
	start_timestamp?: string | null
	view_count?: number | string
}

export const youtubeBasicInfoFactory = Factory.define<
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
	Record<string, unknown>,
	YoutubeBasicInfoParams
>(({ sequence, transientParams }) => ({
	id: `${sequence}`.padStart(11, '0'),
	is_live: false,
	is_upcoming: false,
	is_live_content: false,
	start_timestamp: null,
	view_count: 0,
	...transientParams,
}))

interface YoutubePlayerInfoParams {
	videoId?: string
	title?: string
	membersOnly?: boolean
	omitViewCount?: boolean
	/** The length in the video details, rounded to the nearest second. */
	lengthSeconds?: string
	/** The length in the microformat, rounded up as on a card. */
	microformatLengthSeconds?: string
}

export const youtubePlayerInfoFactory = Factory.define<
	InstanceType<typeof YT.VideoInfo>,
	YoutubePlayerInfoParams
>(({ sequence, transientParams }) => {
	const videoId = transientParams.videoId ?? `${sequence}`.padStart(11, '0')
	const title = transientParams.title ?? `Video ${sequence}`

	const videoDetails = {
		videoId,
		title,
		lengthSeconds: transientParams.lengthSeconds ?? '60',
		channelId: 'UC0000000000000000000000',
		author: 'Test Channel',
		isLiveContent: false,
		// oxlint-disable-next-line typescript/strict-boolean-expressions, anti-slop/no-conditional-empty-object-spread
		...(transientParams.omitViewCount ? {} : { viewCount: '1234' }),
	}

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const playabilityStatus = transientParams.membersOnly
		? {
				status: 'UNPLAYABLE',
				errorScreen: {
					playerLegacyDesktopYpcOfferRenderer: { offerId: 'sponsors_only_video' },
				},
			}
		: { status: 'OK' }

	const data = {
		playabilityStatus,
		videoDetails,
		microformat: {
			playerMicroformatRenderer: {
				title: { simpleText: title },
				description: { simpleText: '' },
				publishDate: '2026-01-01T00:00:00Z',
				externalVideoId: videoId,
				lengthSeconds: transientParams.microformatLengthSeconds,
			},
		},
	}

	return new YT.VideoInfo(
		[{ success: true, status_code: 200, data }],
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
		null as unknown as ConstructorParameters<typeof YT.VideoInfo>[1],
		'cpn',
	)
})

interface YoutubeRssEntryParams {
	videoId?: string
	title?: string
	channelTitle?: string
	published?: string
	isShort?: boolean
	views?: number
}

// oxlint-disable-next-line eslint/func-style
const escapeXml = (value: string) =>
	value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const youtubeRssEntryFactory = Factory.define<{ xml: string }, YoutubeRssEntryParams>(
	({ sequence, transientParams }) => {
		const videoId = transientParams.videoId ?? `${sequence}`.padStart(11, '0')
		const title = escapeXml(transientParams.title ?? `Video ${sequence}`)
		const channelTitle = escapeXml(transientParams.channelTitle ?? 'Test Channel')

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		const href = transientParams.isShort
			? `https://www.youtube.com/shorts/${videoId}`
			: `https://www.youtube.com/watch?v=${videoId}`

		return {
			xml: `<entry>
	<yt:videoId>${videoId}</yt:videoId>
	<title>${title}</title>
	<link rel="alternate" href="${href}"/>
	<author><name>${channelTitle}</name></author>
	<published>${transientParams.published ?? '2026-01-01T00:00:00Z'}</published>
	<media:group><media:community><media:statistics views="${transientParams.views ?? 0}"/></media:community></media:group>
</entry>`,
		}
	},
)

export const youtubeSearchResponseFactory = Factory.define<ReturnType<typeof Parser.parseResponse>>(
	() =>
		Parser.parseResponse({
			contents: {
				twoColumnSearchResultsRenderer: {
					primaryContents: {
						sectionListRenderer: {
							contents: [
								{
									itemSectionRenderer: {
										contents: [youtubeSearchVideoFactory.transient({ id: 'search00004' }).build()],
									},
								},
							],
						},
					},
				},
			},
		}),
)
