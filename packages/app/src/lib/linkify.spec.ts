import { describe, expect, it } from 'bun:test'

import { escapeHtml, linkify, rewriteYoutubeUrl, unwrapYoutubeRedirect } from './linkify'

describe('linkify helpers', () => {
	// ---------------------------------------------------------------------------
	// escapeHtml
	// ---------------------------------------------------------------------------

	describe('escapeHtml', () => {
		it('escapes &', () => {
			expect(escapeHtml('a & b')).toBe('a &amp; b')
		})
		it('escapes <', () => {
			expect(escapeHtml('<script>')).toBe('&lt;script&gt;')
		})
		it('escapes >', () => {
			expect(escapeHtml('a>b')).toBe('a&gt;b')
		})
		it('escapes "', () => {
			expect(escapeHtml('"hello"')).toBe('&quot;hello&quot;')
		})
		it("escapes '", () => {
			expect(escapeHtml("it's")).toBe('it&#39;s')
		})
		it('escapes backtick', () => {
			expect(escapeHtml('`cmd`')).toBe('&#96;cmd&#96;')
		})
		it('handles empty string', () => {
			expect(escapeHtml('')).toBe('')
		})
		it('handles plain text unchanged', () => {
			expect(escapeHtml('hello world')).toBe('hello world')
		})
	})

	// ---------------------------------------------------------------------------
	// rewriteYoutubeUrl
	// ---------------------------------------------------------------------------

	describe('rewriteYoutubeUrl', () => {
		it('rewrites youtube.com/watch?v=X to /watch?v=X', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/watch?v=DLOQOUWmRpI')).toBe(
				'/watch?v=DLOQOUWmRpI',
			)
		})
		it('preserves t= param', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/watch?v=DLOQOUWmRpI&t=90')).toBe(
				'/watch?v=DLOQOUWmRpI&t=90',
			)
		})
		it('preserves list= param', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/watch?v=DLOQOUWmRpI&list=PLabc')).toBe(
				'/watch?v=DLOQOUWmRpI&list=PLabc',
			)
		})
		it('rewrites youtu.be/<id> to /watch?v=<id>', () => {
			expect(rewriteYoutubeUrl('https://youtu.be/DLOQOUWmRpI')).toBe('/watch?v=DLOQOUWmRpI')
		})
		it('rewrites /shorts/<id>', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/shorts/DLOQOUWmRpI')).toBe(
				'/watch?v=DLOQOUWmRpI',
			)
		})
		it('rewrites /@handle', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/@MrBeast')).toBe('/@MrBeast')
		})
		it('rewrites /channel/<id> to /channel/<id>', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/channel/UCsyn1234567890')).toBe(
				'/channel/UCsyn1234567890',
			)
		})
		it('rewrites /playlist?list=<id>', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/playlist?list=PLabc123')).toBe(
				'/playlist?list=PLabc123',
			)
		})
		it('keeps /c/<name> and /user/<name> on the instance', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/c/MrBeast')).toBe('/c/MrBeast')
			expect(rewriteYoutubeUrl('https://www.youtube.com/user/MrBeast')).toBe('/user/MrBeast')
		})
		it('writes the start time as the seconds /watch takes', () => {
			for (const [url, route] of [
				['https://youtu.be/DLOQOUWmRpI?t=1m30s', '/watch?v=DLOQOUWmRpI&t=90'],
				['https://youtu.be/DLOQOUWmRpI?si=abc&t=90s', '/watch?v=DLOQOUWmRpI&t=90'],
				['https://www.youtube.com/watch?v=DLOQOUWmRpI&t=1h2m3s', '/watch?v=DLOQOUWmRpI&t=3723'],
				/* 0 starts over a saved position, and a live start counts back from the edge. */
				['https://youtu.be/DLOQOUWmRpI?t=0', '/watch?v=DLOQOUWmRpI&t=0'],
				['https://www.youtube.com/watch?v=DLOQOUWmRpI&t=-30', '/watch?v=DLOQOUWmRpI&t=-30'],
				['https://youtu.be/DLOQOUWmRpI?t=soon', '/watch?v=DLOQOUWmRpI'],
				['https://youtu.be/DLOQOUWmRpI?t=', '/watch?v=DLOQOUWmRpI'],
				['https://youtu.be/DLOQOUWmRpI?t=1%26list%3DPLabc', '/watch?v=DLOQOUWmRpI'],
			]) {
				expect(rewriteYoutubeUrl(url)).toBe(route)
			}
		})
		it('keeps the playlist of any video link, unless /watch would refuse it', () => {
			for (const [url, route] of [
				['https://youtu.be/DLOQOUWmRpI?list=PLabc&t=1m30s', '/watch?v=DLOQOUWmRpI&list=PLabc&t=90'],
				['https://www.youtube.com/live/DLOQOUWmRpI?list=PLabc', '/watch?v=DLOQOUWmRpI&list=PLabc'],
				['https://youtu.be/DLOQOUWmRpI?list=PL%22%3E%3Cb%3E', '/watch?v=DLOQOUWmRpI'],
			]) {
				expect(rewriteYoutubeUrl(url)).toBe(route)
			}
		})
		it('rewrites /live/<id>', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/live/DLOQOUWmRpI?si=abc')).toBe(
				'/watch?v=DLOQOUWmRpI',
			)
		})
		it('reads parameters after `&` in a youtu.be path, as YouTube does', () => {
			expect(rewriteYoutubeUrl('https://youtu.be/DLOQOUWmRpI&t=1m30s')).toBe(
				'/watch?v=DLOQOUWmRpI&t=90',
			)
			expect(rewriteYoutubeUrl('https://youtu.be/DLOQOUWmRpI&feature=youtu.be?list=PLabc')).toBe(
				'/watch?v=DLOQOUWmRpI&list=PLabc',
			)
		})
		it('keeps a link with a malformed video id on the instance', () => {
			expect(rewriteYoutubeUrl('https://www.youtube.com/shorts/abc')).toBe('/watch?v=abc')
		})
		it('returns null for a host that only looks like YouTube', () => {
			for (const url of [
				'https://youtu.be.example.com/DLOQOUWmRpI',
				'https://notyoutube.com/live/DLOQOUWmRpI',
				'https://youtube.com@example.com/live/DLOQOUWmRpI',
				'https://example.com/live/DLOQOUWmRpI?u=youtube.com',
			]) {
				expect(rewriteYoutubeUrl(url)).toBeNull()
			}
		})
		it('returns null for a YouTube page without a video', () => {
			expect(rewriteYoutubeUrl('https://youtu.be/')).toBeNull()

			for (const path of ['', 'watch', 'live', 'embed/videoseries?list=PLabc']) {
				expect(rewriteYoutubeUrl(`https://www.youtube.com/${path}`)).toBeNull()
			}
		})
		it('returns null for non-YouTube URLs', () => {
			expect(rewriteYoutubeUrl('https://example.com/page')).toBeNull()
		})
		it('returns null for javascript: URLs', () =>
			// oxlint-disable-next-line eslint/no-script-url, typescript/no-confusing-void-expression -- security test input
			expect(rewriteYoutubeUrl('javascript:alert(1)')).toBeNull())
		it('returns null for invalid URLs', () => {
			expect(rewriteYoutubeUrl('not a url')).toBeNull()
		})
	})

	describe('unwrapYoutubeRedirect', () => {
		it('returns the target of a www.youtube.com redirect', () => {
			expect(
				unwrapYoutubeRedirect(
					'https://www.youtube.com/redirect?event=comments&redir_token=abc&q=https%3A%2F%2Fbit.ly%2F4inH1fU',
				),
			).toBe('https://bit.ly/4inH1fU')
		})
		it('returns the target of an m.youtube.com redirect', () => {
			expect(
				unwrapYoutubeRedirect(
					'https://m.youtube.com/redirect?q=https%3A%2F%2Fexample.com%2Fx%3Fa%3D1',
				),
			).toBe('https://example.com/x?a=1')
		})
		it('returns a URL that is not a redirect unchanged', () => {
			expect(unwrapYoutubeRedirect('https://www.youtube.com/@MrBeast')).toBe(
				'https://www.youtube.com/@MrBeast',
			)
			expect(unwrapYoutubeRedirect('https://example.com/redirect?q=https%3A%2F%2Fbit.ly%2Fx')).toBe(
				'https://example.com/redirect?q=https%3A%2F%2Fbit.ly%2Fx',
			)
		})
		it('returns a redirect whose q is not an http(s) URL unchanged', () => {
			const redirect = 'https://www.youtube.com/redirect?q=javascript%3Aalert(1)'

			expect(unwrapYoutubeRedirect(redirect)).toBe(redirect)
			expect(unwrapYoutubeRedirect('https://www.youtube.com/redirect')).toBe(
				'https://www.youtube.com/redirect',
			)
		})
	})

	// ---------------------------------------------------------------------------
	// linkify
	// ---------------------------------------------------------------------------

	describe('linkify', () => {
		it('escapes plain text (XSS prevention)', () => {
			expect(linkify('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
		})
		it('escapes attribute-breaking input', () => {
			expect(linkify('"hello" & goodbye')).toBe('&quot;hello&quot; &amp; goodbye')
		})
		it('escapes javascript: in plain text', () =>
			// oxlint-disable-next-line eslint/no-script-url, typescript/no-confusing-void-expression -- security test input
			expect(linkify('javascript:alert(1)')).not.toContain('<a'))
		it('linkifies a plain https URL as external', () => {
			const html = linkify('visit https://example.com for info')
			expect(html).toContain('href="https://example.com"')
			expect(html).toContain('rel="noreferrer noopener nofollow"')
		})
		it('rewrites YouTube watch URL to internal route', () => {
			const html = linkify('watch https://www.youtube.com/watch?v=DLOQOUWmRpI here')
			expect(html).toContain('href="/watch?v=DLOQOUWmRpI"')
			expect(html).not.toContain('rel=')
		})
		it('rewrites youtu.be short links', () => {
			const html = linkify('see https://youtu.be/DLOQOUWmRpI')
			expect(html).toContain('href="/watch?v=DLOQOUWmRpI"')
		})
		it('does not linkify plain text without URLs', () => {
			expect(linkify('hello world')).toBe('hello world')
		})
		it('handles multiple URLs in text', () => {
			const html = linkify('https://www.youtube.com/watch?v=abc and https://example.com/page')
			expect(html).toContain('href="/watch?v=abc"')
			expect(html).toContain('href="https://example.com/page"')
		})
		it('does not inject raw HTML from description', () => {
			const html = linkify('"><img src=x onerror=alert(1)>')
			// The text is safely escaped; <img and > are not present as raw HTML elements
			expect(html).not.toContain('<img')
			expect(html).toContain('&lt;img')
		})
	})
})
