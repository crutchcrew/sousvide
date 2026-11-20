/** `listYoutubePlaylistVideoIds`, what a copy of a YouTube playlist reads; `youtube-playlist.spec.ts` covers the cards. */

import { describe, expect, it } from 'bun:test'

import { Parser, type YT } from 'youtubei.js'

import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoRawFactory } from '#tests/factories/playlist-video'
import { youtubeLockupFactory } from '#tests/factories/youtube'

import { listYoutubePlaylistVideoIds } from './youtube-playlist'

/* YouTube lists a playlist's videos as lockups since November 2026. */
const romanTelescopeIds = ['romanTele01', 'romanTele02', 'romanTele03']

/** A YouTube that answers `first`, and `next` for its continuation. */
function youtube(first: YT.Playlist, next: YT.Playlist = first) {
	return {
		fetchPlaylist: async () => {
			await Promise.resolve()

			return first
		},
		fetchNext: async () => {
			await Promise.resolve()

			return next
		},
	}
}

describe('listYoutubePlaylistVideoIds', () => {
	it('reads a playlist whose page lists its videos as lockups, in order', async () => {
		const page = youtubePlaylistFactory
			.transient({
				title: 'Nancy Grace Roman Space Telescope',
				items: romanTelescopeIds.map((id) =>
					Parser.parseItem(youtubeLockupFactory.transient({ id }).build()),
				),
			})
			.build()

		expect(await listYoutubePlaylistVideoIds('PLF98rxtslw6s', 5000, youtube(page))).toEqual({
			title: 'Nancy Grace Roman Space Telescope',
			videoIds: romanTelescopeIds,
		})
	})

	it('still reads a playlist that lists its videos as playlist videos, unplayable ones included', async () => {
		const page = youtubePlaylistFactory
			.transient({
				title: 'Older layout',
				items: [
					playlistVideoRawFactory.transient({ videoId: 'olderVideo1' }).build(),
					playlistVideoRawFactory.transient({ videoId: 'olderVideo2', isPlayable: false }).build(),
				].map((item) => Parser.parseItem(item)),
			})
			.build()

		expect(await listYoutubePlaylistVideoIds('PLolderlayout', 5000, youtube(page))).toEqual({
			title: 'Older layout',
			videoIds: ['olderVideo1', 'olderVideo2'],
		})
	})

	it('skips an item that is not a video', async () => {
		const nestedPlaylist = youtubeLockupFactory
			.transient({ id: 'PLnested', contentType: 'PLAYLIST' })
			.build()

		const page = youtubePlaylistFactory
			.transient({ title: 'Only a playlist', items: [Parser.parseItem(nestedPlaylist)] })
			.build()

		expect(await listYoutubePlaylistVideoIds('PLonlyplaylist', 5000, youtube(page))).toEqual({
			title: 'Only a playlist',
			videoIds: [],
		})
	})

	it('walks the continuations and stops at the limit', async () => {
		const last = youtubePlaylistFactory
			.transient({
				items: ['pageTwo0001', 'pageTwo0002'].map((videoId) =>
					Parser.parseItem(playlistVideoRawFactory.transient({ videoId }).build()),
				),
			})
			.build()

		const first = youtubePlaylistFactory
			.transient({
				title: 'Two pages',
				items: ['pageOne0001', 'pageOne0002'].map((videoId) =>
					Parser.parseItem(playlistVideoRawFactory.transient({ videoId }).build()),
				),
				next: last,
			})
			.build()

		const all = await listYoutubePlaylistVideoIds('PLtwopages', 5000, youtube(first, last))
		const capped = await listYoutubePlaylistVideoIds('PLtwopages', 3, youtube(first, last))

		expect([all.videoIds, capped.videoIds]).toEqual([
			['pageOne0001', 'pageOne0002', 'pageTwo0001', 'pageTwo0002'],
			['pageOne0001', 'pageOne0002', 'pageTwo0001'],
		])
	})

	it('falls back to the id for a playlist without a title', async () => {
		const page = youtubePlaylistFactory
			.transient({
				title: '',
				items: [
					Parser.parseItem(playlistVideoRawFactory.transient({ videoId: 'untitled001' }).build()),
				],
			})
			.build()

		expect(await listYoutubePlaylistVideoIds('PLuntitled', 5000, youtube(page))).toEqual({
			title: 'PLuntitled',
			videoIds: ['untitled001'],
		})
	})
})
