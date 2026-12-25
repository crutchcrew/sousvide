import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Helpers, Parser, YTNodes } from 'youtubei.js'

import * as channel from '#/server/channel'
import * as youtubeModule from '#/server/youtube'
import { youtubeLockupFactory } from '#tests/factories/youtube'

import { fetchChannelTab, getChannelTab } from './server/tabs'

describe('tabs', () => {
	afterEach(() => {
		mock.restore()
	})

	it('continues with exactly one browse and excludes header continuation tokens', async () => {
		const body = new YTNodes.ContinuationItem({
			continuationEndpoint: { continuationCommand: { token: 'next' } },
		})

		const header = new YTNodes.ContinuationItem({
			continuationEndpoint: { continuationCommand: { token: 'header' } },
		})

		const memo = new Helpers.Memo()
		memo.set('ContinuationItem', [header, body])
		const headerMemo = new Helpers.Memo()
		headerMemo.set('ContinuationItem', [header])

		const execute = mock().mockResolvedValue({
			on_response_received_actions_memo: memo,
			header_memo: headerMemo,
		})

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Only actions are used on this continuation path.
		spyOn(youtubeModule, 'youtube').mockResolvedValue({
			actions: { execute },
		} as unknown as Awaited<ReturnType<typeof youtubeModule.youtube>>)
		const id = 'UCexamplexxxxxxxxxxxxxxx'

		spyOn(channel, 'getChannelsInfo').mockResolvedValue(
			new Map([[id, { id, handle: 'example', displayName: 'Example', avatarUrl: null }]]),
		)

		const profile = spyOn(channel, 'getChannelPage')
		expect(await getChannelTab(id, 'videos', { continuation: 'raw' })).toEqual({
			items: [],
			continuation: 'next',
		})
		expect(execute.mock.calls).toEqual([['/browse', { continuation: 'raw', parse: true }]])
		expect(profile).not.toHaveBeenCalled()
	})

	it('uses the initial page handle without attributing unknown playlist handles', async () => {
		const ownerPlaylist = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					metadataParts: ['Playlist'],
					metadataUrls: ['/@%4DkBhD'],
				})
				.build(),
		)

		const unknownPlaylist = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					metadataParts: ['Playlist'],
					metadataUrls: ['/@otherhandle'],
				})
				.build(),
		)

		const feed = { playlists: [ownerPlaylist, unknownPlaylist], memo: new Helpers.Memo(), page: {} }
		const getPlaylists = mock().mockResolvedValue(feed)

		const fake = {
			metadata: { title: 'Marques Brownlee', vanity_channel_url: 'https://www.youtube.com/@mkbhd' },
			has_playlists: true,
			getPlaylists,
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Fake implements the metadata and playlist tab used here.
		const page = fake as unknown as Awaited<ReturnType<typeof channel.getChannelPage>>
		const id = 'UCBJycsmduvYEL83R_U4JriQ'

		expect(await fetchChannelTab(id, 'playlists', { page })).toMatchObject({
			items: [
				{ item: { author: 'Marques Brownlee', authorId: id } },
				{ item: { author: '', authorId: '' } },
			],
		})
		expect(getPlaylists).toHaveBeenCalledTimes(1)
	})

	it('applies Popular to the requested shorts feed', async () => {
		const memo = new Helpers.Memo()

		const feed = {
			videos: [],
			playlists: [],
			memo,
			page: {},
			applyFilter: mock().mockResolvedValue({ videos: [], playlists: [], memo, page: {} }),
		}

		const getShorts = mock().mockResolvedValue(feed)
		const fake = { metadata: {}, has_shorts: true, getShorts }
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Fake implements only the requested tab.
		const page = fake as unknown as Awaited<ReturnType<typeof channel.getChannelPage>>
		spyOn(channel, 'getChannelPage').mockResolvedValue(page)

		expect(
			await getChannelTab('UCsortxxxxxxxxxxxxxxxxxx', 'shorts', { sortBy: 'popular' }),
		).toEqual({
			items: [],
			continuation: null,
		})
		expect(feed.applyFilter.mock.calls).toEqual([['Popular']])
	})

	it('reports an absent optional tab with the upstream message', async () => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: Only the availability flag is read.
		spyOn(channel, 'getChannelPage').mockResolvedValue({ has_courses: false } as Awaited<
			ReturnType<typeof channel.getChannelPage>
		>)
		await expect(getChannelTab('UCabsentxxxxxxxxxxxxxxxx', 'courses')).rejects.toThrow(
			'This channel does not have a courses tab',
		)
	})

	it.each(['videos', 'playlists'] as const)(
		'resolves authors on continued %s tabs without another browse',
		async (tab) => {
			const response = Parser.parseResponse({
				onResponseReceivedActions: [
					{
						appendContinuationItemsAction: {
							continuationItems: [
								youtubeLockupFactory
									.transient({
										id: tab === 'playlists' ? 'PLauthor' : 'author00001',
										title: 'No byline',
										contentType: tab === 'playlists' ? 'PLAYLIST' : 'VIDEO',
										metadataParts: tab === 'playlists' ? ['Playlist'] : [],
										metadataUrls: ['/@EXAMPLE'],
									})
									.build(),
							],
						},
					},
				],
			})

			const execute = mock().mockResolvedValue(response)

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Fake provides the only client API used by continuation.
			const client = { actions: { execute } } as unknown as Awaited<
				ReturnType<typeof youtubeModule.youtube>
			>

			spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
			const id = 'UCauthorxxxxxxxxxxxxxxxx'

			const info = spyOn(channel, 'getChannelsInfo').mockResolvedValue(
				new Map([[id, { id, handle: 'example', displayName: 'Example', avatarUrl: null }]]),
			)

			const page = await getChannelTab(id, tab, { continuation: 'raw' })
			expect(page.items).toMatchObject(
				tab === 'playlists'
					? [{ kind: 'playlist', item: { author: 'Example', authorId: id } }]
					: [{ kind: 'video', item: { channel: { id, displayName: 'Example' } } }],
			)
			expect(info.mock.calls).toEqual([[[id], { fetch: false }]])
			expect(execute).toHaveBeenCalledTimes(1)
		},
	)

	it('attributes continued playlists of a channel with no stored row to its owner', async () => {
		const response = Parser.parseResponse({
			onResponseReceivedActions: [
				{
					appendContinuationItemsAction: {
						continuationItems: [
							youtubeLockupFactory
								.transient({
									id: 'PLunstored',
									contentType: 'PLAYLIST',
									metadataParts: ['Playlist'],
									metadataUrls: ['/@example'],
								})
								.build(),
						],
					},
				},
			],
		})

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Fake provides the only client API used by continuation.
		const client = {
			actions: { execute: mock().mockResolvedValue(response) },
		} as unknown as Awaited<ReturnType<typeof youtubeModule.youtube>>

		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
		const id = 'UCunstoredxxxxxxxxxxxxxx'
		spyOn(channel, 'getChannelsInfo').mockResolvedValue(new Map())

		spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			handle: 'example',
			displayName: 'Example',
			avatarUrl: null,
		})

		const page = await getChannelTab(id, 'playlists', { continuation: 'raw' })

		expect(page.items).toMatchObject([
			{ kind: 'playlist', item: { author: 'Example', authorId: id } },
		])
	})
})
