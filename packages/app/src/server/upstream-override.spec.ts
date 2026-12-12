import { serve } from 'bun'
import { afterAll, describe, expect, it } from 'bun:test'

import { overrideFetch, parseUpstreamOverride, upstreamOverrideFrom } from './upstream-override'

const MOCK = 'http://127.0.0.1:18150'

function target(value: string, url: string): string | null {
	return parseUpstreamOverride(value)(new URL(url))?.href ?? null
}

describe('upstream override', () => {
	const server = serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: async (request) =>
			new Response(`${request.method} ${new URL(request.url).pathname} ${await request.text()}`),
	})

	afterAll(async () => {
		await server.stop(true)
	})

	describe('parseUpstreamOverride', () => {
		it('maps an exact host to the base origin and keeps the path and query', () => {
			expect(target(`i.ytimg.com=${MOCK}`, 'https://i.ytimg.com/vi/abc/hq.jpg?x=1')).toBe(
				`${MOCK}/vi/abc/hq.jpg?x=1`,
			)
		})

		it('prefixes the base path without its trailing slash', () => {
			expect(target(`i.ytimg.com=${MOCK}/ytimg/`, 'https://i.ytimg.com/vi/a/b.jpg')).toBe(
				`${MOCK}/ytimg/vi/a/b.jpg`,
			)
		})

		it('matches a wildcard at any depth but not the bare domain', () => {
			const value = `*.googlevideo.com=${MOCK}/gv`

			expect(target(value, 'https://rr1---sn-ab.googlevideo.com/videoplayback?id=1')).toBe(
				`${MOCK}/gv/videoplayback?id=1`,
			)
			expect(target(value, 'https://a.b.googlevideo.com/x')).toBe(`${MOCK}/gv/x`)
			expect(target(value, 'https://googlevideo.com/x')).toBeNull()
			expect(target(value, 'https://evilgooglevideo.com/x')).toBeNull()
		})

		it('prefers an exact host, then the longest wildcard, then the catch-all', () => {
			const value = `*=${MOCK}/any, *.com=${MOCK}/com,*.ytimg.com=${MOCK}/ytimg,i.ytimg.com=${MOCK}/i`

			expect(target(value, 'https://i.ytimg.com/a')).toBe(`${MOCK}/i/a`)
			expect(target(value, 'https://i9.ytimg.com/a')).toBe(`${MOCK}/ytimg/a`)
			expect(target(value, 'https://www.youtube.com/a')).toBe(`${MOCK}/com/a`)
			expect(target(value, 'https://example.org/a')).toBe(`${MOCK}/any/a`)
		})

		it('drops the original port and ignores host case in the pattern', () => {
			expect(target(`I.YTIMG.COM=${MOCK}`, 'https://i.ytimg.com:8443/a')).toBe(`${MOCK}/a`)
		})

		it.each([
			['no separator', 'i.ytimg.com'],
			['an empty host', `=${MOCK}`],
			['a bad host', `i_ytimg.com=${MOCK}`],
			['a mid-host wildcard', `i.*.com=${MOCK}`],
			['a non-URL base', 'i.ytimg.com=mock'],
			['a non-http base', 'i.ytimg.com=ftp://127.0.0.1'],
			['a base with a query', `i.ytimg.com=${MOCK}/?a=1`],
			['a base with credentials', 'i.ytimg.com=http://u:p@127.0.0.1'],
			['a duplicate pattern', `*=${MOCK},*=${MOCK}`],
		])('rejects %s', (_, value) => {
			expect(() => parseUpstreamOverride(value)).toThrow('SOUSVIDE_UPSTREAM_OVERRIDE')
		})
	})

	describe('upstreamOverrideFrom', () => {
		it('is off without SOUSVIDE_BENCH=1, even with a value that would not parse', () => {
			expect(upstreamOverrideFrom({ SOUSVIDE_UPSTREAM_OVERRIDE: '*=nonsense' })).toBeNull()
			expect(
				upstreamOverrideFrom({ SOUSVIDE_BENCH: 'true', SOUSVIDE_UPSTREAM_OVERRIDE: `*=${MOCK}` }),
			).toBeNull()
		})

		it('is off in bench mode without a value', () => {
			expect(upstreamOverrideFrom({ SOUSVIDE_BENCH: '1' })).toBeNull()
			expect(
				upstreamOverrideFrom({ SOUSVIDE_BENCH: '1', SOUSVIDE_UPSTREAM_OVERRIDE: ' ' }),
			).toBeNull()
		})

		it('parses the value in bench mode', () => {
			const override = upstreamOverrideFrom({
				SOUSVIDE_BENCH: '1',
				SOUSVIDE_UPSTREAM_OVERRIDE: `*=${MOCK}`,
			})

			expect(override?.(new URL('https://example.com/a'))?.href).toBe(`${MOCK}/a`)
			expect(() =>
				upstreamOverrideFrom({ SOUSVIDE_BENCH: '1', SOUSVIDE_UPSTREAM_OVERRIDE: '*=nonsense' }),
			).toThrow('SOUSVIDE_UPSTREAM_OVERRIDE')
		})
	})

	describe('overrideFetch', () => {
		const mocked = overrideFetch(
			parseUpstreamOverride(`i.ytimg.com=http://127.0.0.1:${server.port}/ytimg`),
			fetch,
		)

		it('sends a mapped URL to the mock and keeps the original URL on the response', async () => {
			const response = await mocked('https://i.ytimg.com/vi/a/hq.jpg')

			expect(await response.text()).toBe('GET /ytimg/vi/a/hq.jpg ')
			expect(response.url).toBe('https://i.ytimg.com/vi/a/hq.jpg')
		})

		it('carries a Request’s method and body', async () => {
			const response = await mocked(
				new Request('https://i.ytimg.com/post', { method: 'POST', body: 'payload' }),
			)

			expect(await response.text()).toBe('POST /ytimg/post payload')
		})

		it('passes an unmapped URL through unchanged', async () => {
			const response = await mocked(`http://127.0.0.1:${server.port}/direct`)

			expect(await response.text()).toBe('GET /direct ')
			expect(response.url).toBe(`http://127.0.0.1:${server.port}/direct`)
		})
	})
})
