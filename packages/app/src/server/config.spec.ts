import { describe, expect, it, spyOn } from 'bun:test'

import { type } from 'arktype'

import { configSchema, environmentSnapshot, parseConfig } from './config'
import { firstValidationMessage, validationMessage } from './validation'

describe('config', () => {
	describe('Invidious API config', () => {
		it('Invidious API is opt-in and accepts on', () => {
			expect(parseConfig({}).SOUSVIDE_ENABLE_INVIDIOUS_API).toBe('off')
			expect(
				parseConfig({ SOUSVIDE_ENABLE_INVIDIOUS_API: 'on' }).SOUSVIDE_ENABLE_INVIDIOUS_API,
			).toBe('on')
		})

		it('invalid Invidious API setting warns and defaults off', () => {
			const warning = spyOn(console, 'warn').mockImplementation(() => {
				/* Silence expected errors during this assertion. */
			})

			try {
				expect(
					parseConfig({ SOUSVIDE_ENABLE_INVIDIOUS_API: 'yes' }).SOUSVIDE_ENABLE_INVIDIOUS_API,
				).toBe('off')
				expect(warning).toHaveBeenCalledTimes(1)
			} finally {
				warning.mockRestore()
			}
		})
	})

	describe('YouTube dislikes config', () => {
		it('is on by default, without an override', () => {
			const config = parseConfig({})

			expect(config.SOUSVIDE_YOUTUBE_DISLIKES_ENABLED).toBe('true')
			expect(config.SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE).toBeUndefined()
		})

		it('accepts false and a proxy URL', () => {
			expect(
				parseConfig({
					SOUSVIDE_YOUTUBE_DISLIKES_ENABLED: 'false',
					SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE: 'https://ryd.example.test/',
				}),
			).toMatchObject({
				SOUSVIDE_YOUTUBE_DISLIKES_ENABLED: 'false',
				SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE: 'https://ryd.example.test/',
			})
		})

		it('rejects a URL with a query', () => {
			expect(
				configSchema({ SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE: 'https://ryd.example.test/?a=1' }),
			).toBeInstanceOf(type.errors)
		})

		it('rejects a value other than true or false', () => {
			expect(configSchema({ SOUSVIDE_YOUTUBE_DISLIKES_ENABLED: 'off' })).toBeInstanceOf(type.errors)
		})
	})

	describe('configSchema', () => {
		it('keeps defaults, CSV transforms, and valid IPv4/IPv6/CIDR proxies', () => {
			const result = configSchema({
				SOUSVIDE_AUTH_SECRETS: `${'a'.repeat(32)},${'b'.repeat(32)}`,
				SOUSVIDE_TRUST_PROXY: '127.0.0.1,2001:db8::1,10.0.0.0/8,2001:db8::/64',
				SOUSVIDE_PUBLIC_ORIGIN: 'https://example.test',
				IGNORED: 'value',
			})

			expect(result).not.toBeInstanceOf(type.errors)

			if (result instanceof type.errors) {
				return
			}

			expect(result.SOUSVIDE_DATABASE_PATH).toBe('sousvide.db')
			expect(result.SOUSVIDE_MIGRATIONS_PATH).toBe('src/db/migrations')
			expect(result.SOUSVIDE_ACCESS).toBe('private')
			expect(result.SOUSVIDE_REGISTRATION).toBe('invite')
			expect(result.SOUSVIDE_AUTH_SECRETS).toEqual(['a'.repeat(32), 'b'.repeat(32)])
			expect(result.SOUSVIDE_TRUST_PROXY).toEqual([
				'127.0.0.1',
				'2001:db8::1',
				'10.0.0.0/8',
				'2001:db8::/64',
			])
			expect(result.SOUSVIDE_PUBLIC_ORIGIN).toBe('https://example.test')
			expect('IGNORED' in result).toBe(false)
		})

		it('uses empty arrays as defaults and preserves the URL validation message', () => {
			const defaults = configSchema({})
			expect(defaults).not.toBeInstanceOf(type.errors)

			if (defaults instanceof type.errors) {
				return
			}

			expect(defaults.SOUSVIDE_AUTH_SECRETS).toEqual([])
			expect(defaults.SOUSVIDE_TRUST_PROXY).toEqual([])

			const invalidUrl = configSchema({ SOUSVIDE_PUBLIC_ORIGIN: 'not a URL' })
			expect(invalidUrl).toBeInstanceOf(type.errors)

			if (invalidUrl instanceof type.errors) {
				expect(firstValidationMessage(invalidUrl)).toBe('Invalid URL')
			}

			const invalidAccess = configSchema({ SOUSVIDE_ACCESS: 'internal' })
			expect(invalidAccess).toBeInstanceOf(type.errors)

			if (invalidAccess instanceof type.errors) {
				expect(firstValidationMessage(invalidAccess)).toBe(
					'Invalid option: expected one of "public"|"private"',
				)
			}
		})

		it('rejects malformed URLs and CIDR prefixes', () => {
			for (const environment of [
				{ SOUSVIDE_PUBLIC_ORIGIN: 'not a URL' },
				{ SOUSVIDE_TRUST_PROXY: '10.0.0.0/33' },
				{ SOUSVIDE_TRUST_PROXY: '2001:db8::/129' },
				{ SOUSVIDE_TRUST_PROXY: '10.0.0.0/08' },
				{ SOUSVIDE_TRUST_PROXY: 'fe80::1%eth0' },
				{ SOUSVIDE_TRUST_PROXY: 'fe80::1%eth0/64' },
			]) {
				expect(configSchema(environment)).toBeInstanceOf(type.errors)
			}
		})

		it('requires HTTPS SOUSVIDE_PUBLIC_ORIGIN when SOUSVIDE_HTTP_REDIRECT_PORT is set', () => {
			const base = {
				SOUSVIDE_TLS_CERT_PATH: '/cert.pem',
				SOUSVIDE_TLS_KEY_PATH: '/key.pem',
				SOUSVIDE_HTTP_REDIRECT_PORT: '8080',
			}

			for (const environment of [
				base,
				{ ...base, SOUSVIDE_PUBLIC_ORIGIN: 'http://example.test' },
			]) {
				const result = configSchema(environment)
				expect(result).toBeInstanceOf(type.errors)

				if (result instanceof type.errors) {
					expect(
						result.issues.some((issue) => issue.path[0] === 'SOUSVIDE_HTTP_REDIRECT_PORT'),
					).toBe(true)
				}
			}

			expect(
				configSchema({ ...base, SOUSVIDE_PUBLIC_ORIGIN: 'https://example.test' }),
			).not.toBeInstanceOf(type.errors)
		})

		it('rejects SOUSVIDE_HTTP_REDIRECT_PORT when it matches SOUSVIDE_PORT', () => {
			const base = {
				SOUSVIDE_TLS_CERT_PATH: '/cert.pem',
				SOUSVIDE_TLS_KEY_PATH: '/key.pem',
				SOUSVIDE_PUBLIC_ORIGIN: 'https://svid.example.com',
			}

			for (const environment of [
				{ ...base, SOUSVIDE_PORT: '7676', SOUSVIDE_HTTP_REDIRECT_PORT: '7676' },
				{ ...base, SOUSVIDE_PORT: '8080', SOUSVIDE_HTTP_REDIRECT_PORT: '8080' },
			]) {
				const result = configSchema(environment)
				expect(result).toBeInstanceOf(type.errors)

				if (result instanceof type.errors) {
					const redirectIssue = result.issues.find(
						(issue) => issue.path[0] === 'SOUSVIDE_HTTP_REDIRECT_PORT',
					)

					if (redirectIssue === undefined) {
						throw new Error('Expected an SOUSVIDE_HTTP_REDIRECT_PORT issue')
					}

					const message = validationMessage(redirectIssue)
					expect(message).toContain('SOUSVIDE_PORT')
					expect(message).not.toMatch(/TLS|SOUSVIDE_PUBLIC_ORIGIN/u)
				}
			}

			expect(
				configSchema({ ...base, SOUSVIDE_PORT: '8081', SOUSVIDE_HTTP_REDIRECT_PORT: '8080' }),
			).not.toBeInstanceOf(type.errors)
			// Without SOUSVIDE_PORT the server may listen on a PORT set for the adapter: `src/start.ts` checks that
			expect(
				configSchema({ ...base, PORT: '8443', SOUSVIDE_HTTP_REDIRECT_PORT: '7676' }),
			).not.toBeInstanceOf(type.errors)
		})
	})

	describe('parseConfig', () => {
		it('defaults invalid development values while preserving valid overrides and the input', () => {
			// oxlint-disable-next-line eslint/no-empty-function
			const warning = spyOn(console, 'warn').mockImplementation(() => {})

			try {
				const environment = {
					SOUSVIDE_DATABASE_PATH: 'custom.db',
					SOUSVIDE_ACCESS: 'invalid',
					SOUSVIDE_PUBLIC_ORIGIN: 'not a URL',
					SOUSVIDE_AUTH_SECRETS: 'too-short',
					SOUSVIDE_TRUST_PROXY: '10.0.0.0/33',
					SOUSVIDE_REGISTRATION: 'closed',
				}

				const before = { ...environment }
				const result = parseConfig(environment)
				expect(result.SOUSVIDE_DATABASE_PATH).toBe('custom.db')
				expect(result.SOUSVIDE_REGISTRATION).toBe('closed')
				expect(result.SOUSVIDE_ACCESS).toBe('private')
				expect(result.SOUSVIDE_PUBLIC_ORIGIN).toBeUndefined()
				expect(result.SOUSVIDE_AUTH_SECRETS).toEqual([])
				expect(result.SOUSVIDE_TRUST_PROXY).toEqual([])
				expect(environment).toEqual(before)
				const secret = 'a'.repeat(32)
				const parsed = parseConfig(Object.freeze({ SOUSVIDE_AUTH_SECRETS: secret }))
				expect(parsed.SOUSVIDE_AUTH_SECRETS).toEqual([secret])
				expect(warning).toHaveBeenCalledTimes(1)
			} finally {
				warning.mockRestore()
			}
		})

		it('rejects invalid production values rather than defaulting them', () => {
			expect(() => parseConfig({ NODE_ENV: 'production', SOUSVIDE_ACCESS: 'invalid' })).toThrow(
				'Invalid configuration:',
			)
		})

		it('stops a production instance that still sets a setting under its old name', () => {
			expect(() =>
				parseConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://sousvide.example.com' }),
			).toThrow('PUBLIC_ORIGIN is now SOUSVIDE_PUBLIC_ORIGIN')
		})

		it('leaves HOST and PORT to the Node adapter', () => {
			expect(() =>
				parseConfig({ NODE_ENV: 'production', HOST: '0.0.0.0', PORT: '7676' }),
			).not.toThrow()
			expect(() =>
				parseConfig({
					NODE_ENV: 'production',
					HOST: '0.0.0.0',
					PORT: '7676',
					SOUSVIDE_HOST: '0.0.0.0',
					SOUSVIDE_PORT: '7676',
				}),
			).not.toThrow()
		})

		it('stops a production instance whose HOST or PORT SOUSVIDE_HOST or SOUSVIDE_PORT would override', () => {
			expect(() =>
				parseConfig({ NODE_ENV: 'production', PORT: '8080', SOUSVIDE_PORT: '7676' }),
			).toThrow('PORT is now SOUSVIDE_PORT')
			expect(() =>
				parseConfig({ NODE_ENV: 'production', HOST: '127.0.0.1', SOUSVIDE_HOST: '0.0.0.0' }),
			).toThrow('HOST is now SOUSVIDE_HOST')
		})

		it('stops a production instance that turned SponsorBlock off under the old name', () => {
			expect(() =>
				parseConfig(environmentSnapshot({ NODE_ENV: 'production', SPONSORBLOCK_URL: '' })),
			).toThrow('SPONSORBLOCK_URL is now SOUSVIDE_SPONSORBLOCK_URL')
		})
	})

	describe('environmentSnapshot', () => {
		it('treats empty values as unset, except the SponsorBlock URL, where empty means off', () => {
			expect(
				environmentSnapshot({
					SOUSVIDE_BACKUP_DIR: '',
					SOUSVIDE_SPONSORBLOCK_URL: '',
					SPONSORBLOCK_URL: '',
					SOUSVIDE_ACCESS: 'public',
				}),
			).toEqual({ SOUSVIDE_SPONSORBLOCK_URL: '', SPONSORBLOCK_URL: '', SOUSVIDE_ACCESS: 'public' })
		})

		it('ignores the SOUSVIDE_PORT a Kubernetes Service named sousvide sets, and keeps a real one', () => {
			expect(environmentSnapshot({ SOUSVIDE_PORT: 'tcp://10.96.0.12:7676' })).toEqual({})
			expect(environmentSnapshot({ SOUSVIDE_PORT: '8080' })).toEqual({ SOUSVIDE_PORT: '8080' })
			expect(
				parseConfig(environmentSnapshot({ SOUSVIDE_PORT: 'tcp://10.96.0.12:7676' })).SOUSVIDE_PORT,
			).toBeUndefined()
		})
	})
})
