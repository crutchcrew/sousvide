import { describe, expect, it } from 'bun:test'

import { Parser } from 'youtubei.js'

import { parseVideoRenderer } from '#/server/video-card'
import { youtubeSearchChannelFactory, youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { parseSearchType, searchFilters } from '../types'
import { parseSearchChannel } from './search'

// A fixed clock for reproducible relative dates (2027-01-11T13:20:00Z).
const NOW = 1_800_000_000_000

// ---------------------------------------------------------------------------
// Parser inputs
// ---------------------------------------------------------------------------

async function loadVideoRenderer() {
	return Parser.parseItem(
		youtubeSearchVideoFactory
			.transient({
				id: '8xAdPqfRQa0',
				title: 'I was FORCED to Make a Tough Decision',
				channelId: 'UCBur6ZOAqhjRs9PadDArozQ',
				channelName: 'BocaBola',
				handle: 'BocaBola_',
			})
			.build(),
	)
}

const COLLABORATORS: { id: string; name: string; handle: string; avatarUrl?: string }[] = [
	{ id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', name: 'Linus Tech Tips', handle: 'LinusTechTips' },
	{ id: 'UCBur6ZOAqhjRs9PadDArozQ', name: 'BocaBola', handle: 'BocaBola_' },
]

async function loadCollaboration(collaborators = COLLABORATORS) {
	return Parser.parseItem(
		youtubeSearchVideoFactory.transient({ id: '8xAdPqfRQa0', collaborators }).build(),
	)
}

async function loadSearchChannel() {
	return Parser.parseItem(
		youtubeSearchChannelFactory
			.transient({
				id: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
				title: 'Linus Tech Tips',
				handle: 'LinusTechTips',
				subscriberCount: '16.9M subscribers',
				avatarUrl: '//yt3.ggpht.com/linus',
			})
			.build(),
	)
}

describe('search server', () => {
	// ---------------------------------------------------------------------------
	// parseVideoRenderer
	// ---------------------------------------------------------------------------

	describe('parseVideoRenderer', () => {
		it('reads the exact view count over the rounded one', () => {
			const raw = youtubeSearchVideoFactory
				.transient({ views: '20K views', exactViews: '20,731 views' })
				.build()

			expect(parseVideoRenderer(Parser.parseItem(raw))?.views).toBe(20_731)
		})

		it('parses the generated video id', async () => {
			const node = await loadVideoRenderer()
			const result = parseVideoRenderer(node, { now: NOW })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('8xAdPqfRQa0')
		})

		it('extracts the title', async () => {
			const node = await loadVideoRenderer()
			const result = parseVideoRenderer(node, { now: NOW })
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.title).toBe('I was FORCED to Make a Tough Decision')
		})

		it('extracts channel id and handle', async () => {
			const node = await loadVideoRenderer()
			const result = parseVideoRenderer(node, { now: NOW })
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.channel.id).toBe('UCBur6ZOAqhjRs9PadDArozQ')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.channel.handle).toBe('BocaBola_')
		})

		it('decodes the percent-encoded handle of a non-ASCII channel link', () => {
			const raw = youtubeSearchVideoFactory.transient({ handle: '%C5%9Eafak' }).build()

			expect(parseVideoRenderer(Parser.parseItem(raw))?.channel.handle).toBe('Şafak')
		})

		describe('collaboration video', () => {
			it('names the first channel in the dialog as the main channel', async () => {
				const result = parseVideoRenderer(await loadCollaboration(), { now: NOW })
				expect(result?.channel.id).toBe('UCXuqSBlHAE6Xw-yeJA0Tunw')
				expect(result?.channel.handle).toBe('LinusTechTips')
			})

			it('keeps the byline as the display name', async () => {
				const result = parseVideoRenderer(await loadCollaboration(), { now: NOW })
				expect(result?.channel.displayName).toBe('Linus Tech Tips and 1 more')
			})

			it('takes the avatar from the main channel', async () => {
				const result = parseVideoRenderer(
					await loadCollaboration([
						{ ...COLLABORATORS[0], avatarUrl: 'https://yt3.ggpht.com/linus' },
						...COLLABORATORS.slice(1),
					]),
					{ now: NOW },
				)

				expect(result?.channel.avatarUrl).toContain('/img/usr/linus')
			})

			it('leaves the channel unresolved on a card with no author id and no collaborators', () => {
				const result = parseVideoRenderer({
					type: 'Video',
					video_id: 'abc',
					author: { name: 'Nobody' },
				})

				expect(result?.channel).toMatchObject({ id: null, handle: null, displayName: 'Nobody' })
			})
		})

		it('returns null for a non-Video node type', () => {
			expect(parseVideoRenderer({ type: 'Channel' })).toBeNull()
		})

		it('returns null when node is null', () => {
			expect(parseVideoRenderer(null)).toBeNull()
		})

		it('returns null when video_id is missing', () => {
			expect(parseVideoRenderer({ type: 'Video', video_id: '' })).toBeNull()
		})
	})

	// ---------------------------------------------------------------------------
	// parseSearchChannel
	// ---------------------------------------------------------------------------

	describe('parseSearchChannel', () => {
		it('parses the generated channel id', async () => {
			const node = await loadSearchChannel()
			const result = parseSearchChannel(node)
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('UCXuqSBlHAE6Xw-yeJA0Tunw')
		})

		it('strips @ from the handle', async () => {
			const node = await loadSearchChannel()
			const result = parseSearchChannel(node)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.handle).toBe('LinusTechTips')
		})

		it('extracts display name', async () => {
			const node = await loadSearchChannel()
			const result = parseSearchChannel(node)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.displayName).toBe('Linus Tech Tips')
		})

		it('extracts subscriber count text', async () => {
			const node = await loadSearchChannel()
			const result = parseSearchChannel(node)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.subscriberCountText).toBe('16.9M subscribers')
		})

		it('proxies the avatar URL through /img/usr/', async () => {
			const node = await loadSearchChannel()
			const result = parseSearchChannel(node)
			// oxlint-disable-next-line eslint/require-unicode-regexp, typescript/no-non-null-assertion
			expect(result!.avatarUrl).toMatch(/^\/img\/usr\//)
		})

		it('returns null for a non-Channel node type', () => {
			expect(parseSearchChannel({ type: 'Video' })).toBeNull()
		})

		it('returns null when node is null', () => {
			expect(parseSearchChannel(null)).toBeNull()
		})

		it('returns null when channel id is empty', () => {
			expect(parseSearchChannel({ type: 'Channel', id: '' })).toBeNull()
		})
	})

	describe('result types', () => {
		it('maps each chip to the youtubei.js search filters', () => {
			expect(searchFilters(null)).toEqual({})
			expect(searchFilters('videos')).toEqual({ type: 'video' })
			expect(searchFilters('channels')).toEqual({ type: 'channel' })
			expect(searchFilters('shorts')).toEqual({ type: 'shorts' })
			expect(searchFilters('playlists')).toEqual({ type: 'playlist' })
			expect(searchFilters('live')).toEqual({ type: 'video', features: ['live'] })
		})

		it('accepts only known types', () => {
			expect(parseSearchType('live')).toBe('live')
			expect(parseSearchType('movies')).toBeNull()
			expect(parseSearchType(null)).toBeNull()
		})
	})
})
