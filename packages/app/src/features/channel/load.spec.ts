import { describe, expect, it } from 'bun:test'

import { channelPath } from '#/lib/channel-path'

import { channelNavTabs, closestTab, loadChannel, tabPath } from './load'
import type { ChannelProfile } from './server'

const noTabs: ChannelProfile = {
	id: 'UCsamifyingplus000000000',
	handle: 'Samifyingplus',
	displayName: 'Samifying+',
	avatarUrl: null,
	bannerUrl: null,
	description: '',
	subscribers: null,
	videos: null,
	hasVideos: false,
	hasStreams: false,
	hasShorts: false,
	hasPlaylists: false,
	hasPodcasts: false,
	hasReleases: false,
	hasShows: false,
	hasPosts: false,
	hasSearch: true,
	about: null,
}

describe('load', () => {
	describe('tabPath', () => {
		const handleChannel = { id: 'UCsamifyingplus000000000', handle: 'Samifyingplus' }

		it.each([
			['videos', '/@Samifyingplus'],
			['streams', '/@Samifyingplus/streams'],
			['shorts', '/@Samifyingplus/shorts'],
			['playlists', '/@Samifyingplus/playlists'],
			['podcasts', '/@Samifyingplus/podcasts'],
			['releases', '/@Samifyingplus/releases'],
			['shows', '/@Samifyingplus/shows'],
			['posts', '/@Samifyingplus/posts'],
			['search', '/@Samifyingplus/search'],
		] as const)('builds the %s tab path as %s', (tab, path) => {
			expect(tabPath(handleChannel, tab)).toBe(path)
		})

		it('URL-encodes handles with special characters', () => {
			expect(tabPath({ id: handleChannel.id, handle: 'Şafak' }, 'shorts')).toBe(
				'/@%C5%9Eafak/shorts',
			)
		})

		it('builds /channel/<id> paths for a channel without a handle', () => {
			const noHandleChannel = { id: 'UCQ5Ssrs48yJBfOesfDqXUeA', handle: null }

			expect([tabPath(noHandleChannel, 'videos'), tabPath(noHandleChannel, 'posts')]).toEqual([
				'/channel/UCQ5Ssrs48yJBfOesfDqXUeA',
				'/channel/UCQ5Ssrs48yJBfOesfDqXUeA/posts',
			])
		})
	})

	describe('channelPath', () => {
		it('prefers the handle over the id', () => {
			expect(channelPath({ id: 'UCsamifyingplus000000000', handle: 'Samifyingplus' })).toBe(
				'/@Samifyingplus',
			)
		})
	})

	describe('channelNavTabs', () => {
		it('lists the tabs the channel has in nav order, without search', () => {
			expect(
				channelNavTabs({ ...noTabs, hasPosts: true, hasPlaylists: true, hasShorts: true }),
			).toEqual(['shorts', 'playlists', 'posts'])
		})
	})

	describe('closestTab', () => {
		const shortsChannel = { ...noTabs, hasShorts: true, hasPlaylists: true }

		it.each([
			['videos', 'shorts'],
			['streams', 'shorts'],
			['playlists', 'playlists'],
			['search', 'search'],
		] as const)('shows a channel without videos asked for %s its %s tab', (tab, shown) => {
			expect(closestTab(shortsChannel, tab)).toBe(shown)
		})

		it('keeps the requested tab when the channel has none', () => {
			expect(closestTab(noTabs, 'videos')).toBe('videos')
		})
	})

	describe('loadChannel', () => {
		it('returns 404 for a value that is not a channel id', async () => {
			expect(await loadChannel({ id: '../watch' })).toEqual({ statusCode: 404 })
		})
	})
})
