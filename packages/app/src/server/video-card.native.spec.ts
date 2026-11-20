import { describe, expect, it } from 'bun:test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { nativeVideoCard } from './video-card.native'

const options = { origin: 'https://video.example', now: 1_900_000_000 }

describe('nativeVideoCard', () => {
	it('adds signed 480x360 and 1280x720 thumbnails and keeps every other field', () => {
		const card = feedCardFactory.build({ id: 'dQw4w9WgXcQ' })
		const native = nativeVideoCard(card, options)

		expect(native).toMatchObject(card)
		expect(native.thumbnailUrl).toMatch(
			/^https:\/\/video\.example\/vi\/dQw4w9WgXcQ\/hqdefault\.jpg\?sve=\d+&sigh=/u,
		)
		expect(native.thumbnailLargeUrl).toMatch(
			/^https:\/\/video\.example\/vi\/dQw4w9WgXcQ\/hq720\.jpg\?sve=\d+&sigh=/u,
		)
	})

	it.each([
		['a raw YouTube avatar', 'https://yt3.ggpht.com/avatar=s88-c-k-c0x00ffffff-no-rj'],
		['a proxied avatar path', '/img/usr/avatar=s48-c-k-c0x00ffffff-no-rj'],
	])('signs %s at 176 px', (_name, avatarUrl) => {
		const card = feedCardFactory.build({
			channel: { id: 'UCuAXFkgsw1L7xaCfnd5JJOw', handle: null, displayName: 'Alice', avatarUrl },
		})

		const { channel } = nativeVideoCard(card, options)

		expect(channel).toMatchObject({ id: 'UCuAXFkgsw1L7xaCfnd5JJOw', displayName: 'Alice' })
		expect(channel.avatarUrl).toMatch(
			/^https:\/\/video\.example\/ggpht\/avatar=s176\?sve=\d+&sigh=/u,
		)
	})

	it('keeps a missing avatar null', () => {
		const card = feedCardFactory.build()

		expect(nativeVideoCard(card, options).channel.avatarUrl).toBeNull()
	})
})
