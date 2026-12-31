import { describe, expect, it } from 'bun:test'

import { isVideoId, parseVideoQuery, watchUrl } from './video-query'

describe('video query', () => {
	describe('parseVideoQuery', () => {
		it.each([
			['dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['  dQw4w9WgXcQ  ', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/watch?v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2', { id: 'dQw4w9WgXcQ', list: 'PL123' }],
			['http://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://music.youtube.com/watch?v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://youtu.be/dQw4w9WgXcQ?si=abc', { id: 'dQw4w9WgXcQ' }],
			['youtu.be/dQw4w9WgXcQ?t=42', { id: 'dQw4w9WgXcQ', t: 42 }],
			['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s', { id: 'dQw4w9WgXcQ', t: 90 }],
			['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s', { id: 'dQw4w9WgXcQ', t: 3723 }],
			['https://www.youtube.com/shorts/dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=10', { id: 'dQw4w9WgXcQ', t: 10 }],
			['HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			[
				'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&origin=http://example.com',
				{ id: 'dQw4w9WgXcQ' },
			],
			['  https://youtu.be/dQw4w9WgXcQ\n', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/shorts/dQw4w9WgXcQ/?feature=share', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/v/dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/watch?v=%64Qw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['https://youtu.be/dQw4w9WgXcQ?utm_source=x&pp=ygU%3D#comments', { id: 'dQw4w9WgXcQ' }],
		])('%s', (query, expected) => {
			expect(parseVideoQuery(query)).toEqual(expected)
		})

		it.each([
			'',
			'cats',
			// oxlint-disable-next-line eslint/no-inline-comments
			'programming', // Valid id shape, but an ordinary word
			'Programming',
			'how to cook pasta',
			// oxlint-disable-next-line eslint/no-inline-comments
			String.raw`\dQw4w9WgXcQ`, // Escaped: search literally
		])('not a video: %p', (query) => {
			expect(parseVideoQuery(query)).toBeNull()
		})

		it.each([
			// oxlint-disable-next-line eslint/no-inline-comments
			'dQw4w9WgXcB', // Last char can't occur in a real id
			'https://www.youtube.com/@mkbhd',
			'https://www.youtube.com/playlist?list=PL123',
			'https://www.youtube.com/watch?v=short',
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ/../x',
			'https://evil.example/watch?v=dQw4w9WgXcQ',
			'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
			'https://notyoutu.be/dQw4w9WgXcQ',
			'youtube is great for music videos',
			'https://www.youtube.com/',
			'https://www.youtube.com/watch?list=PL123',
			'https://www.youtube.com/embed/videoseries?list=PL123',
			'https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw',
			'https://www.youtube.com/redirect?q=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ',
			'https://www.youtube.com/watch/dQw4w9WgXcQ?v=dQw4w9WgXcQ',
			'https://www.youtube.com//watch?v=dQw4w9WgXcQ',
			'https://www.youtube.com/WATCH?v=dQw4w9WgXcQ',
			'https://www.youtube.com/shorts/dQw4w9WgXcQ/more',
			'https://youtu.be/dQw4w9WgXcQ/more',
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=jNQXAC9IVRw',
			'https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ',
			'https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
			String.raw`https://evil.example\@youtube.com/watch?v=dQw4w9WgXcQ`,
			'https://evil.example/https://youtu.be/dQw4w9WgXcQ',
			'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
			'https://ｙｏｕｔｕ.be/dQw4w9WgXcQ',
			'https://youtu.be/dQw4w9WgXcQ\u200B',
			'//youtu.be/dQw4w9WgXcQ',
			'ftp://youtu.be/dQw4w9WgXcQ',
		])('not a video URL: %p', (query) => {
			expect(parseVideoQuery(query)).toBeNull()
		})
	})

	it.each([
		'youtu.be/dQw4w9WgXcQ?t=42 best song',
		'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123 best song',
		'https://youtu.be/dQw4w9WgXcQ#intro best song',
		'best song https://youtu.be/dQw4w9WgXcQ',
		'"https://youtu.be/dQw4w9WgXcQ"',
		'https://youtu.be/dQw4w9WgXcQ?si=a https://youtu.be/jNQXAC9IVRw',
		'https://youtu.be/dQw4w9WgXcQ?si=a\nhttps://youtu.be/jNQXAC9IVRw',
		'https://youtu.be/dQw4w9WgXcQ?si=ahttps://youtu.be/jNQXAC9IVRw',
	])('a link with other text is not a video URL: %p', (query) => {
		expect(parseVideoQuery(query)).toBeNull()
	})

	it.each([
		['t=0', undefined],
		['t=abc', undefined],
		['t=-5', undefined],
		['t=1.5', undefined],
		['t=10&t=20', undefined],
		['t=', undefined],
		['t=90&start=10', 90],
		['t=99999999999999999999', undefined],
		[`t=${'9'.repeat(400)}`, undefined],
	])('start time of ?%s', (search, t) => {
		expect(parseVideoQuery(`https://youtu.be/dQw4w9WgXcQ?${search}`)).toEqual({
			id: 'dQw4w9WgXcQ',
			...(t !== undefined && { t }),
		})
	})

	it.each([
		['list=PL123&index=2', 'PL123'],
		['list=UU123', 'UU123'],
		['list=OLAK5uy_123', 'OLAK5uy_123'],
		// A mix, which has no queue here
		['list=RDdQw4w9WgXcQ', undefined],
		// Would be the viewer's own Watch later here, not the one on YouTube
		['list=WL', undefined],
		['list=PL1&list=PL2', undefined],
		['list=PL1%26t%3D9', undefined],
		['list=', undefined],
	])('playlist of ?%s', (search, list) => {
		expect(parseVideoQuery(`https://youtu.be/dQw4w9WgXcQ?${search}`)).toEqual({
			id: 'dQw4w9WgXcQ',
			...(list !== undefined && { list }),
		})
	})

	it('isVideoId accepts only 11-character ids', () => {
		expect(isVideoId('dQw4w9WgXcQ')).toBe(true)
		expect(isVideoId('dQw4w9WgXc')).toBe(false)
		expect(isVideoId('dQw4w9WgXc!')).toBe(false)
	})

	it('watchUrl builds a watch path, with the start time and playlist when set', () => {
		expect(watchUrl({ id: 'dQw4w9WgXcQ' })).toBe('/watch?v=dQw4w9WgXcQ')
		expect(watchUrl({ id: 'dQw4w9WgXcQ', t: 90 })).toBe('/watch?v=dQw4w9WgXcQ&t=90')
		expect(watchUrl({ id: 'dQw4w9WgXcQ', t: 90, list: 'PL123' })).toBe(
			'/watch?v=dQw4w9WgXcQ&list=PL123&t=90',
		)
	})
})
