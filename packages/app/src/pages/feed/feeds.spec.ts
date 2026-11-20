import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import { XMLParser } from 'fast-xml-parser'

import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import * as documentModule from '#/features/library/server/youtube-playlist-document'
import * as channelModule from '#/server/channel'
import { uploadFactory } from '#tests/factories/video'

import { GET as channelFeed } from './channel/[ucid]'
import { GET as playlistFeed } from './playlist/[plid]'

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' })

const parsedXml = type({ feed: 'object' })

async function feedOf(response: Response) {
	return parsedXml.assert(parser.parse(await response.text())).feed
}

const UCID = 'UCchef000000000000000000'

const FIRST = 'abcdefghijk'

const SECOND = 'bcdefghijkl'

function context(path: string, params: Record<string, string>) {
	const request = new Request(`https://sousvide.test${path}`)

	return { request, url: new URL(request.url), params, locals: { user: null } }
}

describe('feeds', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves a channel as an upstream-shaped Atom feed of its uploads', async () => {
		const uploads = [
			uploadFactory.build({ id: FIRST, channelId: UCID, channelTitle: 'Chef' }),
			uploadFactory.build({ id: SECOND, channelId: UCID, channelTitle: 'Chef' }),
		]

		spyOn(channelModule, 'getChannelUploads').mockResolvedValue(uploads)

		const response = await channelFeed(
			context(`/feed/channel/${UCID}?params=list%3Dabc`, { ucid: UCID }),
			true,
			true,
		)

		const feed = await feedOf(response)

		expect(response.headers.get('Content-Type')).toContain('application/atom+xml')
		expect(feed).toMatchObject({
			id: `yt:channel:${UCID}`,
			'yt:channelId': UCID,
			title: 'Chef',
			author: { name: 'Chef', uri: `https://sousvide.test/channel/${UCID}` },
			entry: [
				{
					id: `yt:video:${FIRST}`,
					'yt:videoId': 'abcdefghijk',
					'yt:channelId': UCID,
					link: { '@href': `https://sousvide.test/watch?list=abc&v=${FIRST}` },
					'media:group': {
						'media:thumbnail': {
							'@url': `https://sousvide.test/vi/${FIRST}/mqdefault.jpg`,
						},
					},
				},
				{ 'yt:videoId': 'bcdefghijkl' },
			],
		})
	})

	it('serves a playlist feed and answers atom errors for bad ids', async () => {
		const load = spyOn(documentModule, 'getYoutubePlaylistDocument')
		load.mockResolvedValueOnce({
			id: 'PLfeed',
			title: 'Feed list',
			author: 'Chef',
			authorId: UCID,
			authorImage: null,
			subtitle: null,
			description: '',
			descriptionHtml: '',
			thumbnail: null,
			videoCount: 1,
			viewCount: 0,
			updated: 1_700_000_000,
			videos: [
				{
					id: 'abcdefghijk',
					title: 'One & <only>',
					type: 'video',
					duration: 61,
					views: 0,
					publishedAt: null,
					scheduledAt: null,
					startedAt: null,
					membersOnly: false,
					channel: { id: UCID, handle: null, displayName: 'Chef', avatarUrl: null },
					index: 0,
				},
			],
		})
		load.mockRejectedValueOnce(new PlaylistNotFoundError('PLgone'))

		const ok = await playlistFeed(context('/feed/playlist/PLfeed', { plid: 'PLfeed' }), true, true)

		const gone = await playlistFeed(
			context('/feed/playlist/PLgone', { plid: 'PLgone' }),
			true,
			true,
		)

		const mix = await playlistFeed(context('/feed/playlist/RDmix', { plid: 'RDmix' }), true, true)
		const bad = await channelFeed(context('/feed/channel/bad%20id', { ucid: 'bad id' }), true, true)

		const garbage = await playlistFeed(
			context('/feed/playlist/bad%20id', { plid: 'bad id' }),
			true,
			true,
		)

		expect(await feedOf(ok)).toMatchObject({
			id: 'iv:playlist:PLfeed',
			'iv:playlistId': 'PLfeed',
			title: 'Feed list',
			entry: {
				'yt:videoId': 'abcdefghijk',
				title: 'One & <only>',
				published: '2023-11-14T22:13:20+00:00',
			},
		})
		expect([gone.status, mix.status, bad.status, garbage.status]).toEqual([404, 404, 400, 400])
		expect(load).toHaveBeenCalledTimes(2)
		expect(await bad.text()).toBe('<error>Invalid channel ucid provided.</error>')
	})
})
