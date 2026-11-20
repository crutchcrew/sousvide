import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as channel from '#/server/channel'
import * as youtubeModule from '#/server/youtube'

import { getChannelDocument } from './server/document'

const id = 'UCdocumentxxxxxxxxxxxxxx'

describe('document', () => {
	afterEach(() => {
		mock.restore()
	})

	it('builds the document using the shared profile page and uploads', async () => {
		const getAbout = mock().mockResolvedValue(null)

		const page = {
			metadata: { description: 'Description', keywords: ['one', 'two'] },
			header: undefined,
			has_videos: true,
			has_shorts: true,
			has_live_streams: false,
			has_playlists: true,
			has_podcasts: false,
			has_releases: false,
			has_shows: false,
			has_community: true,
			has_search: true,
			getAbout,
		}

		spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			handle: 'example',
			displayName: 'Example',
			avatarUrl: null,
		})
		spyOn(channel, 'getChannelPage').mockResolvedValue(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Minimal page fake covers the exercised extraction fields.
			page as unknown as Awaited<ReturnType<typeof channel.getChannelPage>>,
		)
		const uploads = spyOn(channel, 'getChannelUploads').mockResolvedValue([])
		const client = spyOn(youtubeModule, 'youtube')

		expect(await getChannelDocument(id)).toMatchObject({
			id,
			verified: false,
			tags: ['one', 'two'],
			joined: 0,
			totalViews: 0,
			tabs: ['videos', 'shorts', 'playlists', 'posts'],
			latestVideos: [],
			relatedChannels: [],
		})
		expect({
			about: getAbout.mock.calls.length,
			uploads: uploads.mock.calls.length,
			clients: client.mock.calls.length,
		}).toEqual({ about: 1, uploads: 1, clients: 0 })

		const cachedPage = spyOn(channel, 'getChannelPage').mockRejectedValue(
			new Error('unexpected browse'),
		)

		cachedPage.mockClear()
		await getChannelDocument(id)
		expect(cachedPage).not.toHaveBeenCalled()
	})
})
