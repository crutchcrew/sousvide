import { describe, expect, it } from 'bun:test'

import { isVideoId, parseVideoQuery, watchUrl } from './video-query'

describe('video query', () => {
	describe('parseVideoQuery', () => {
		it.each([
			['dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['  dQw4w9WgXcQ  ', { id: 'dQw4w9WgXcQ' }],
			['https://www.youtube.com/watch?v=dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }],
			['youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2', { id: 'dQw4w9WgXcQ' }],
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
		])('not a video URL: %p', (query) => {
			expect(parseVideoQuery(query)).toBeNull()
		})
	})

	it('isVideoId accepts only 11-character ids', () => {
		expect(isVideoId('dQw4w9WgXcQ')).toBe(true)
		expect(isVideoId('dQw4w9WgXc')).toBe(false)
		expect(isVideoId('dQw4w9WgXc!')).toBe(false)
	})

	it('watchUrl builds a watch path, with the start time when set', () => {
		expect(watchUrl({ id: 'dQw4w9WgXcQ' })).toBe('/watch?v=dQw4w9WgXcQ')
		expect(watchUrl({ id: 'dQw4w9WgXcQ', t: 90 })).toBe('/watch?v=dQw4w9WgXcQ&t=90')
	})
})
