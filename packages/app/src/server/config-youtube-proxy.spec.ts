import { describe, expect, it, spyOn } from 'bun:test'

import { environmentSnapshot, parseConfig } from './config'

describe('YouTube proxy config', () => {
	it('accepts an HTTP proxy and an HTTP or HTTPS rotation hook', () => {
		for (const protocol of ['http', 'https']) {
			expect(
				parseConfig({
					NODE_ENV: 'production',
					SOUSVIDE_YOUTUBE_PROXY: 'http://warp:1080',
					SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: `${protocol}://warp:1081/rotate`,
				}).SOUSVIDE_YOUTUBE_PROXY,
			).toBe('http://warp:1080')
		}
	})

	it.each([
		'socks5://warp:1080',
		'https://warp:1080',
		'garbage',
		'http:/warp',
		'http://user:pass@warp',
	])('rejects proxy %s', (proxy) => {
		expect(() => parseConfig({ NODE_ENV: 'production', SOUSVIDE_YOUTUBE_PROXY: proxy })).toThrow(
			'Invalid configuration:',
		)
	})

	it('reads the empty values compose.yaml passes through as unset', () => {
		const values = parseConfig(
			environmentSnapshot({
				NODE_ENV: 'production',
				SOUSVIDE_YOUTUBE_PROXY: '',
				SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: '',
			}),
		)

		expect(values.SOUSVIDE_YOUTUBE_PROXY).toBeUndefined()
		expect(values.SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL).toBeUndefined()
	})

	it('names the kind of proxy it takes when given another', () => {
		expect(() =>
			parseConfig({ NODE_ENV: 'production', SOUSVIDE_YOUTUBE_PROXY: 'socks5://warp:1080' }),
		).toThrow('SOUSVIDE_YOUTUBE_PROXY: an absolute http:// proxy URL')
	})

	// Dropping the setting, as other invalid values are outside production, would send YouTube
	// traffic from the server's own address.
	it.each([
		[{ SOUSVIDE_YOUTUBE_PROXY: 'socks5://warp:1080' }],
		[
			{
				SOUSVIDE_YOUTUBE_PROXY: 'socks5://warp:1080',
				SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: 'http://warp:1081/rotate',
			},
		],
		[{ SOUSVIDE_YOUTUBE_PROXY: 'http://warp:1080', SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: 'garbage' }],
		[{ SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: 'http://warp:1081/rotate' }],
	])('stops on a mistake in the proxy settings outside production too: %j', (environment) => {
		expect(() => parseConfig(environment)).toThrow('Invalid configuration:')
	})

	it('keeps a valid proxy when another setting is invalid outside production', () => {
		// oxlint-disable-next-line eslint/no-empty-function
		const warning = spyOn(console, 'warn').mockImplementation(() => {})

		try {
			const values = parseConfig({
				SOUSVIDE_ACCESS: 'invalid',
				SOUSVIDE_YOUTUBE_PROXY: 'http://warp:1080',
				SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: 'http://warp:1081/rotate',
			})

			expect(values.SOUSVIDE_ACCESS).toBe('private')
			expect(values.SOUSVIDE_YOUTUBE_PROXY).toBe('http://warp:1080')
			expect(values.SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL).toBe('http://warp:1081/rotate')
		} finally {
			warning.mockRestore()
		}
	})

	it('requires a proxy for rotation and validates its URL', () => {
		expect(() =>
			parseConfig({
				NODE_ENV: 'production',
				SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: 'http://warp/rotate',
			}),
		).toThrow('SOUSVIDE_YOUTUBE_PROXY')

		for (const url of ['garbage', 'file:///rotate', 'socks5://warp']) {
			expect(() =>
				parseConfig({
					NODE_ENV: 'production',
					SOUSVIDE_YOUTUBE_PROXY: 'http://warp:1080',
					SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: url,
				}),
			).toThrow('Invalid configuration:')
		}
	})
})
