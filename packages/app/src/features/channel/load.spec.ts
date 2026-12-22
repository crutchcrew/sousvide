import { describe, expect, it } from 'bun:test'

import { channelPath } from '#/lib/channel-path'

import { loadChannel, tabPath } from './load'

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

	describe('loadChannel', () => {
		it('returns 404 for a value that is not a channel id', async () => {
			expect(await loadChannel({ id: '../watch' })).toEqual({ statusCode: 404 })
		})
	})
})
