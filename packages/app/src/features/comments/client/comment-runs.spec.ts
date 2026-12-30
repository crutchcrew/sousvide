import { describe, expect, it } from 'bun:test'

import { commentSegments } from './comment-runs'

const videoId = 'dQw4w9WgXcQ'

describe('commentSegments', () => {
	it('returns the text alone when there are no runs', () => {
		expect(commentSegments({ text: 'hello', runs: [] }, videoId)).toEqual([
			{ kind: 'text', text: 'hello' },
		])
	})

	it('keeps plain runs as text', () => {
		const segments = commentSegments({ text: 'ab', runs: [{ text: 'a' }, { text: 'b' }] }, videoId)

		expect(segments).toEqual([
			{ kind: 'text', text: 'a' },
			{ kind: 'text', text: 'b' },
		])
	})

	describe('timestamps', () => {
		it.each([42, 0])('seeks to %p seconds', (startSeconds) => {
			const segments = commentSegments(
				{ text: '0:42', runs: [{ text: '0:42', startSeconds }] },
				videoId,
			)

			expect(segments).toEqual([{ kind: 'seek', text: '0:42', seconds: startSeconds }])
		})

		it.each([-1, Number.NaN])('treats %p seconds as plain text', (startSeconds) => {
			const segments = commentSegments({ text: 'x', runs: [{ text: 'x', startSeconds }] }, videoId)

			expect(segments).toEqual([{ kind: 'text', text: 'x' }])
		})
	})

	describe('instance paths', () => {
		it('links other pages in the same tab', () => {
			const segments = commentSegments(
				{ text: 'c', runs: [{ text: 'c', url: '/channel/UCabc' }] },
				videoId,
			)

			expect(segments).toEqual([
				{ kind: 'link', text: 'c', href: '/channel/UCabc', external: false },
			])
		})

		it('links a different video', () => {
			const segments = commentSegments(
				{ text: 'v', runs: [{ text: 'v', url: '/watch?v=other&t=90' }] },
				videoId,
			)

			expect(segments).toEqual([
				{ kind: 'link', text: 'v', href: '/watch?v=other&t=90', external: false },
			])
		})

		it('links this video without a time', () => {
			const url = `/watch?v=${videoId}`

			const segments = commentSegments({ text: 'v', runs: [{ text: 'v', url }] }, videoId)

			expect(segments).toEqual([{ kind: 'link', text: 'v', href: url, external: false }])
		})

		it('links this video with a time that cannot be read', () => {
			const url = `/watch?v=${videoId}&t=soon`

			const segments = commentSegments({ text: 'v', runs: [{ text: 'v', url }] }, videoId)

			expect(segments).toEqual([{ kind: 'link', text: 'v', href: url, external: false }])
		})

		it.each([
			['90', 90],
			['90s', 90],
			['1m30s', 90],
			['1h2m3s', 3723],
			['5m', 300],
		])('seeks this video at t=%s', (offset, seconds) => {
			const url = `/watch?v=${videoId}&t=${offset}`

			const segments = commentSegments({ text: '1:30', runs: [{ text: '1:30', url }] }, videoId)

			expect(segments).toEqual([{ kind: 'seek', text: '1:30', seconds }])
		})

		it.each([
			['', {}],
			[' and startSeconds', { startSeconds: 90 }],
		])('links this video with a playlist and a time%s', (_, start) => {
			const url = `/watch?v=${videoId}&list=PLabc&t=90`

			const segments = commentSegments({ text: 'v', runs: [{ text: 'v', url, ...start }] }, videoId)

			expect(segments).toEqual([{ kind: 'link', text: 'v', href: url, external: false }])
		})
	})

	describe('absolute URLs', () => {
		it.each(['https://example.com/a?b=c', 'http://example.com'])('opens %s externally', (url) => {
			const segments = commentSegments({ text: 'site', runs: [{ text: 'site', url }] }, videoId)

			expect(segments).toEqual([{ kind: 'link', text: 'site', href: url, external: true }])
		})

		it.each([
			// oxlint-disable-next-line eslint/no-script-url -- the hostile URL is what this case checks
			'javascript:alert(1)',
			'data:text/html,<script>alert(1)</script>',
			'//evil.example/phish',
			String.raw`/\evil.example/phish`,
			'mailto:a@example.com',
			'not a url',
			'',
		])('shows %p as plain text', (url) => {
			const segments = commentSegments({ text: 'x', runs: [{ text: 'x', url }] }, videoId)

			expect(segments).toEqual([{ kind: 'text', text: 'x' }])
		})
	})
})
