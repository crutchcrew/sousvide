import { describe, expect, it } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import { fromLockupVideo } from '#/server/video-card'
import { channelInfoFactory } from '#tests/factories/channel'
import { lockupVideoFactory } from '#tests/factories/video'
import { youtubeLockupFactory } from '#tests/factories/youtube'

import { channelTabItem, withTabAuthor } from './server/tab-items'

describe('tab-items', () => {
	it('preserves playlist counts from lockup metadata', () => {
		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					id: 'PLexample',
					title: 'Playlist',
					metadataParts: ['Example author', '12 videos'],
				})
				.build(),
		)

		expect(channelTabItem(node, false)).toMatchObject([
			{ kind: 'playlist', item: { id: 'PLexample', title: 'Playlist', videoCount: 12 } },
		])
	})

	it.each(['ALBUM', 'PODCAST', 'SHOW', 'COURSE'] as const)('lists a %s lockup', (contentType) => {
		const lockup = { contentType, id: 'PLrelease', metadataParts: ['8 videos'] }
		const node = Parser.parseItem(youtubeLockupFactory.transient(lockup).build())

		expect(channelTabItem(node, false)).toMatchObject([
			{ kind: 'playlist', item: { id: 'PLrelease', videoCount: 8 } },
		])
	})

	it.each([
		['a release byline linked to the owner', 'Taylor Swift · Album', true],
		['a course byline without a channel link', 'N/A', false],
	])('attributes %s to the owner', (_label, text, linked) => {
		const owner = channelInfoFactory.build()
		const link = linked ? { navigationEndpoint: { browseEndpoint: { browseId: owner.id } } } : {}

		const node = new YTNodes.Playlist({
			playlistId: 'PLrelease',
			title: { simpleText: 'Release' },
			longBylineText: { runs: [{ text, ...link }] },
			thumbnails: [],
		})

		expect(channelTabItem(node, false, owner)).toMatchObject([
			{ item: { author: owner.displayName, authorId: owner.id } },
		])
	})

	it('lists a GridShow by the playlist it opens', () => {
		const owner = channelInfoFactory.build()

		const node = new YTNodes.GridShow({
			title: { simpleText: 'Season one' },
			navigationEndpoint: { browseEndpoint: { browseId: 'VLPLshow' } },
			longBylineText: { simpleText: '' },
			thumbnailOverlays: [
				{ thumbnailOverlayBottomPanelRenderer: { text: { simpleText: '5 episodes' } } },
			],
		})

		expect(channelTabItem(node, false, owner)).toMatchObject([
			{
				kind: 'playlist',
				item: { id: 'PLshow', videoCount: 5, authorId: owner.id, author: owner.displayName },
			},
		])
	})

	it('parses GridPlaylist short counts when the full count is absent', () => {
		const node = new YTNodes.GridPlaylist({
			playlistId: 'PLgrid',
			title: { simpleText: 'Grid' },
			videoCountShortText: { simpleText: '24 videos' },
			thumbnail: { thumbnails: [] },
			navigationEndpoint: {},
		})

		const owner = channelInfoFactory.build()
		expect(channelTabItem(node, false, owner)).toMatchObject([
			{
				kind: 'playlist',
				item: { id: 'PLgrid', videoCount: 24, author: owner.displayName, authorId: owner.id },
			},
		])
	})
	it.each(
		[
			['/@mkbhd', 'Playlist', 'Marques Brownlee', 'UCBJycsmduvYEL83R_U4JriQ'],
			['/@%4DkBhD', 'Playlist', 'Marques Brownlee', 'UCBJycsmduvYEL83R_U4JriQ'],
			[
				'/channel/UCBJycsmduvYEL83R_U4JriQ',
				'Playlist',
				'Marques Brownlee',
				'UCBJycsmduvYEL83R_U4JriQ',
			],
			[
				'/channel/UCotherxxxxxxxxxxxxxxxxx',
				'Another creator',
				'Another creator',
				'UCotherxxxxxxxxxxxxxxxxx',
			],
			['/@otherhandle', 'Playlist', '', ''],
			['/playlist?list=PLexample', 'View full playlist', '', ''],
			['/watch?v=kMtN9KJHn5Y', 'Watch', '', ''],
			['/@%invalid', 'Playlist', '', ''],
		].map(([url, label, author, authorId]) => ({ url, label, author, authorId })),
	)('resolves author endpoint $url', ({ url, label, author, authorId }) => {
		const owner = channelInfoFactory.build({
			id: 'UCBJycsmduvYEL83R_U4JriQ',
			handle: 'mkbhd',
			displayName: 'Marques Brownlee',
		})

		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					id: 'PLexample',
					metadataParts: [label, 'View full playlist'],
					metadataUrls: [url, '/playlist?list=PLexample'],
				})
				.build(),
		)

		expect(channelTabItem(node, false, owner)).toMatchObject([
			{ kind: 'playlist', item: { author, authorId } },
		])
	})

	it.each([
		[
			{ url: '/@anotherartist', browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'Playlist',
			{ author: '', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
		],
		[
			{ url: '/@anotherartist', browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'Another artist',
			{ author: 'Another artist', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
		],
		[{ url: '/@anotherartist' }, 'Another artist', { author: 'Another artist', authorId: '' }],
		[
			{ url: '/@mkbhd', browseId: 'UCBJycsmduvYEL83R_U4JriQ' },
			'Playlist',
			{ author: 'Marques Brownlee', authorId: 'UCBJycsmduvYEL83R_U4JriQ' },
		],
		[
			{ canonicalBaseUrl: '/@%4DkBhD' },
			'Playlist',
			{ author: 'Marques Brownlee', authorId: 'UCBJycsmduvYEL83R_U4JriQ' },
		],
		[
			{ canonicalBaseUrl: '/@anotherartist' },
			'Another artist',
			{ author: 'Another artist', authorId: '' },
		],
		[
			{ browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'pLaYlIsT',
			{ author: '', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
		],
		[
			{ url: '/channel/UCaaaaaaaaaaaaaaaaaaaaaa', browseId: 'not-a-channel' },
			'Playlist',
			{ author: '', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
		],
		[
			{ url: '/channel/UCBJycsmduvYEL83R_U4JriQ', browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'Another artist',
			{ author: 'Another artist', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
		],
		[
			{ url: '/playlist?list=OLAK5uyExample', browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'Another artist',
			{ author: '', authorId: '' },
		],
		[
			{ url: '/watch?v=kMtN9KJHn5Y', browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
			'Another artist',
			{ author: '', authorId: '' },
		],
	] as const)('resolves album endpoint %j with byline %s', (endpoint, text, expected) => {
		const owner = channelInfoFactory.build({
			id: 'UCBJycsmduvYEL83R_U4JriQ',
			handle: 'mkbhd',
			displayName: 'Marques Brownlee',
		})

		const { url, ...browseEndpoint } = { url: undefined, ...endpoint }

		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					id: 'OLAK5uyExample',
					metadataParts: [text],
					metadataUrls: [url],
					metadataBrowseEndpoints: [browseEndpoint],
				})
				.build(),
		)

		expect(channelTabItem(node, false, owner)).toMatchObject([{ kind: 'playlist', item: expected }])
	})

	it('preserves an empty owner name when resolving a linked label', () => {
		const owner = channelInfoFactory.build({ displayName: '', handle: 'mkbhd' })

		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					metadataParts: ['Playlist'],
					metadataUrls: ['/@mkbhd'],
				})
				.build(),
		)

		expect(channelTabItem(node, false, owner)).toMatchObject([
			{ item: { author: '', authorId: owner.id } },
		])
	})

	it('leaves an unlinked playlist label unattributed', () => {
		const owner = channelInfoFactory.build()

		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({ contentType: 'PLAYLIST', metadataParts: ['Playlist'] })
				.build(),
		)

		expect(channelTabItem(node, false, owner)).toMatchObject([
			{ item: { author: '', authorId: '' } },
		])
	})

	it.each([
		[
			['https://i9.ytimg.com/s_p/PLexample/landscape_maxresdefault.jpg?sqp=cover'],
			'kMtN9KJHn5Y',
			'https://i.ytimg.com/vi/kMtN9KJHn5Y/hqdefault.jpg',
		],
		[['https://i9.ytimg.com/s_p/PLexample/landscape_maxresdefault.jpg'], undefined, null],
		[[], 'invalid', null],
		[
			[
				'https://i9.ytimg.com/s_p/PLexample/cover.jpg',
				'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
			],
			'kMtN9KJHn5Y',
			'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
		],
	] as const)(
		'selects proxyable playlist art from %j',
		(thumbnailUrls, firstVideoId, thumbnailUrl) => {
			const node = Parser.parseItem(
				youtubeLockupFactory
					.transient({
						contentType: 'PLAYLIST',
						collectionThumbnail: true,
						thumbnailUrls: [...thumbnailUrls],
						firstVideoId,
					})
					.build(),
				YTNodes.LockupView,
			)

			if (node === null) {
				throw new Error('Playlist lockup must parse')
			}

			expect(channelTabItem(node, false)).toMatchObject([{ item: { thumbnailUrl } }])
		},
	)

	const owner = { id: 'UCowner', handle: 'owner', avatarUrl: 'owner.jpg' }
	const other = { id: 'UCother', handle: null, avatarUrl: null }

	it.each([
		['takes the owner for a video with no channel', null, owner],
		['fills in the owner on its own video', owner.id, owner],
		["keeps the owner's handle and avatar off another channel's video", other.id, other],
	])('%s', (_label, channelId, channel) => {
		const item = fromLockupVideo(lockupVideoFactory.build({ channelId }))
		const tabOwner = channelInfoFactory.build(owner)

		expect(withTabAuthor({ kind: 'video', item }, tabOwner)).toMatchObject({ item: { channel } })
	})
})
