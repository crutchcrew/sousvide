import { describe, expect, it } from 'bun:test'

import { Parser, Utils, YTNodes } from 'youtubei.js'

import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoRawFactory } from '#tests/factories/playlist-video'

import { loadYoutubePlaylist, PlaylistNotFoundError } from './youtube-playlist'
import { getYoutubePlaylistPage } from './youtube-playlist-document'

// ---------------------------------------------------------------------------
// loadYoutubePlaylist — not-found detection via InnertubeError + Alert
// ---------------------------------------------------------------------------

/**
 * Creates an InnertubeError carrying an Alert node — exactly what the Playlist
 * constructor throws for deleted / private / missing playlists.
 */
function makeAlertError(text = 'This playlist is unavailable.'): Utils.InnertubeError {
	const alert = new YTNodes.Alert({ type: 'ERROR', text: { runs: [{ text }] } })

	return new Utils.InnertubeError(text, alert)
}

describe('YouTube playlist', () => {
	// ---------------------------------------------------------------------------
	// PlaylistNotFoundError
	// ---------------------------------------------------------------------------

	describe('PlaylistNotFoundError', () => {
		it('is an instance of Error', () => {
			const err = new PlaylistNotFoundError('PLtest')
			expect(err).toBeInstanceOf(Error)
		})
		it('includes the playlist id in the message', () => {
			const err = new PlaylistNotFoundError('PLtest')
			expect(err.message).toContain('PLtest')
		})
	})

	describe('loadYoutubePlaylist — error classification', () => {
		it('maps InnertubeError with ERROR Alert to PlaylistNotFoundError', async () => {
			const alertErr = makeAlertError()
			expect(
				await loadYoutubePlaylist('PLtest', () => {
					throw alertErr
				}).catch((error) => error),
			).toBeInstanceOf(PlaylistNotFoundError)
		})

		it('rethrows a plain Error (network failure)', async () => {
			const netErr = new Error('network error')
			expect(
				await loadYoutubePlaylist('PLtest', () => {
					throw netErr
				}).catch((error) => error),
			).toBe(netErr)
		})

		it('rethrows InnertubeError without Alert (e.g. empty-continuation)', async () => {
			const continuationErr = new Utils.InnertubeError(
				'Got empty continuation response. This is likely the end of the playlist.',
			)

			expect(
				await loadYoutubePlaylist('PLtest', () => {
					throw continuationErr
				}).catch((error) => error),
			).toBe(continuationErr)
		})

		it('does NOT classify a message containing "private" by itself as not-found', async () => {
			// A plain error whose text says "private" — must NOT map to PlaylistNotFoundError
			const plainErr = new Error('This playlist is private.')
			expect(
				await loadYoutubePlaylist('PLtest', () => {
					throw plainErr
				}).catch((error) => error),
			).toBe(plainErr)
		})

		it('does NOT classify a message containing "unavailable" by itself as not-found', async () => {
			const plainErr = new Error('Video unavailable')
			expect(
				await loadYoutubePlaylist('PLtest', () => {
					throw plainErr
				}).catch((error) => error),
			).toBe(plainErr)
		})
	})

	// ---------------------------------------------------------------------------
	// Playlist id classification (router logic mirrors playlist.astro)
	// ---------------------------------------------------------------------------

	describe('playlist id classification', () => {
		const YOUTUBE_PREFIXES = ['PL', 'UU', 'OL']
		// oxlint-disable-next-line eslint/func-style
		const isYoutubePlaylist = (id: string) => YOUTUBE_PREFIXES.some((p) => id.startsWith(p))

		// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
		const isLocalId = (id: string) =>
			// oxlint-disable-next-line eslint/require-unicode-regexp
			/^[A-Za-z0-9_-]{16}$/.test(id) || ['WL', 'LL', 'HL'].some((p) => id.startsWith(p))

		// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
		const isRadio = (id: string) => id.startsWith('RD')

		it('classifies PL… as YouTube', () => {
			expect(isYoutubePlaylist('PLsyn123456789012345')).toBe(true)
		})
		it('classifies UU… as YouTube', () => {
			expect(isYoutubePlaylist('UUsyn123456789012345')).toBe(true)
		})
		it('classifies OL… as YouTube', () => {
			expect(isYoutubePlaylist('OLsyn123456789012345')).toBe(true)
		})
		it('classifies WL as local system playlist', () => {
			expect(isLocalId('WLabcdefghij123456')).toBe(true)
		})
		it('classifies LL as local system playlist', () => {
			expect(isLocalId('LLabcdefghij123456')).toBe(true)
		})
		it('classifies HL as local system playlist', () => {
			expect(isLocalId('HLabcdefghij123456')).toBe(true)
		})
		it('classifies 16-char user id as local', () => {
			expect(isLocalId('abcdefghij123456')).toBe(true)
		})
		it('classifies RD… as radio (not supported)', () => {
			expect(isRadio('RDabcdef')).toBe(true)
		})
		it('does not classify PL as local', () => {
			expect(isLocalId('PLtest')).toBe(false)
		})
		it('does not classify RD as YouTube', () => {
			expect(isYoutubePlaylist('RDtest')).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// getYoutubePlaylistPage — item mapping from generated parser input
	// ---------------------------------------------------------------------------

	describe('getYoutubePlaylistPage — item mapping', () => {
		it('maps playable PlaylistVideo items to VideoCardData', async () => {
			const playlistItems = [
				{ id: 'DLOQOUWmRpI', title: 'Test Video 1', isPlayable: true },
				{ id: 'aBcDeFgHiJk', title: 'Test Video 2', isPlayable: true },
				{ id: 'notPlayableXX', title: 'Deleted Video', isPlayable: false },
			]

			// oxlint-disable-next-line anti-slop/no-array-filter-map
			const items = playlistItems
				.map((item, index) =>
					Parser.parseItem(
						playlistVideoRawFactory
							.transient({
								videoId: item.id,
								position: index + 1,
								title: item.title,
								isPlayable: item.isPlayable,
								channelId: 'UCsynthetic123456789012',
								channelName: 'Test Channel',
								durationSeconds: 630,
							})
							.build(),
					),
				)
				.filter(Boolean)

			const testPlaylist = youtubePlaylistFactory
				.transient({
					title: 'Test Playlist',
					author: 'Test Channel',
					totalItems: playlistItems.length,
					items,
				})
				.build()

			const result = await getYoutubePlaylistPage('PLmapped', undefined, {
				fetchPlaylist: async () => testPlaylist,
			})

			expect(result).toMatchObject({
				title: 'Test Playlist',
				author: 'Test Channel',
				videoCount: 3,
			})
			// Only playable items should appear in the video list
			const playableCount = playlistItems.filter((item) => item.isPlayable).length
			expect(result.videos.length).toBe(playableCount)
		})

		it('skips non-playable items', async () => {
			const playableVideo = Parser.parseItem(
				playlistVideoRawFactory.build(
					{},
					{
						transient: {
							videoId: 'DLOQOUWmRpI',
							position: 1,
							title: 'Playable video',
							isPlayable: true,
							channelId: 'UCsynthetic123456789012',
							channelName: 'Ch',
							durationSeconds: 60,
						},
					},
				),
			)

			const unplayableVideo = Parser.parseItem(
				playlistVideoRawFactory.build(
					{},
					{
						transient: {
							videoId: 'notPlayableXX',
							position: 2,
							title: 'Unplayable video',
							isPlayable: false,
							channelId: 'UCsynthetic123456789012',
							channelName: 'Ch',
							durationSeconds: 0,
						},
					},
				),
			)

			const testPlaylist = youtubePlaylistFactory.build(
				{},
				{
					transient: {
						title: 'Test playlist',
						author: 'A',
						totalItems: 2,
						items: [playableVideo, unplayableVideo],
					},
				},
			)

			const result = await getYoutubePlaylistPage('PLskipped', undefined, {
				fetchPlaylist: async () => testPlaylist,
			})

			expect(result.videos).toHaveLength(1)
			expect(result.videos[0].id).toBe('DLOQOUWmRpI')
		})

		it('maps duration from PlaylistVideo', async () => {
			const durationVideo = Parser.parseItem(
				playlistVideoRawFactory.build(
					{},
					{
						transient: {
							videoId: 'DLOQOUWmRpI',
							position: 1,
							title: 'Duration video',
							isPlayable: true,
							channelId: 'UCsynthetic123456789012',
							channelName: 'Ch',
							durationSeconds: 630,
						},
					},
				),
			)

			const testPlaylist = youtubePlaylistFactory.build(
				{},
				{
					transient: { title: 'Test playlist', author: 'A', totalItems: 1, items: [durationVideo] },
				},
			)

			const result = await getYoutubePlaylistPage('PLduration', undefined, {
				fetchPlaylist: async () => testPlaylist,
			})

			expect(result.videos[0].duration).toBe(630)
		})
	})
})
