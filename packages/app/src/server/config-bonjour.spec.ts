import { spawnSync } from 'bun'
import { describe, expect, it, spyOn } from 'bun:test'
import { execPath } from 'node:process'

import { type } from 'arktype'

import { configSchema, environmentSnapshot, parseConfig } from './config'

describe('Bonjour config', () => {
	it('defaults off with the sousvide name and treats an empty name as unset', () => {
		expect(parseConfig(environmentSnapshot({ SOUSVIDE_BONJOUR_NAME: '' }))).toMatchObject({
			SOUSVIDE_ENABLE_BONJOUR: 'off',
			SOUSVIDE_BONJOUR_NAME: 'sousvide',
		})
	})

	it.each([
		'http://localhost:7676',
		'http://sousvide.localhost.',
		'http://127.0.0.2',
		'http://[::1]',
		'http://[::ffff:127.0.0.1]',
		'http://0.0.0.0',
		'http://[::]',
		'file:///sousvide',
	])('rejects Bonjour with an unreachable origin %s in production', (origin) => {
		expect(() =>
			parseConfig({
				NODE_ENV: 'production',
				SOUSVIDE_ENABLE_BONJOUR: 'on',
				SOUSVIDE_PUBLIC_ORIGIN: origin,
			}),
		).toThrow(/SOUSVIDE_ENABLE_BONJOUR:.*SOUSVIDE_PUBLIC_ORIGIN/u)
	})

	it('rejects Bonjour without a public origin in production', () => {
		expect(() => parseConfig({ NODE_ENV: 'production', SOUSVIDE_ENABLE_BONJOUR: 'on' })).toThrow(
			/SOUSVIDE_ENABLE_BONJOUR:.*SOUSVIDE_PUBLIC_ORIGIN/u,
		)
	})

	it('requires the normalized URL to fit a single TXT entry', () => {
		const host = 'a'.repeat(60)
		const origin = `https://${host}.${host}.${host}.${'a'.repeat(57)}`
		const setting = { SOUSVIDE_ENABLE_BONJOUR: 'on' }

		expect(
			configSchema({ ...setting, SOUSVIDE_PUBLIC_ORIGIN: `${origin}/a/long/path` }),
		).not.toBeInstanceOf(type.errors)
		expect(() =>
			parseConfig({ ...setting, NODE_ENV: 'production', SOUSVIDE_PUBLIC_ORIGIN: `${origin}a` }),
		).toThrow('255-byte Bonjour TXT entry')
	})

	it('exposes the normalized origin and configured name at runtime', () => {
		const runtime = spawnSync(
			[
				execPath,
				'--no-env-file',
				'-e',
				"import { config } from './config'; console.log(JSON.stringify(config.bonjour))",
			],
			{
				cwd: import.meta.dir,
				env: {
					NODE_ENV: 'production',
					SOUSVIDE_ENABLE_BONJOUR: 'on',
					SOUSVIDE_BONJOUR_NAME: 'Living Room',
					SOUSVIDE_PUBLIC_ORIGIN: 'https://Sousvide.HOME.ARPA:443/',
				},
			},
		)

		expect(runtime.exitCode).toBe(0)
		expect(runtime.stdout.toString().trim()).toBe(
			'{"name":"Living Room","origin":"https://sousvide.home.arpa"}',
		)
	})

	it('validates name bytes and characters while Bonjour is off', () => {
		const exact = '界'.repeat(21)

		expect(parseConfig({ SOUSVIDE_BONJOUR_NAME: exact }).SOUSVIDE_BONJOUR_NAME).toBe(exact)
		expect(() =>
			parseConfig({ NODE_ENV: 'production', SOUSVIDE_BONJOUR_NAME: `${exact}a` }),
		).toThrow('63 UTF-8 bytes')
		expect(() => parseConfig({ NODE_ENV: 'production', SOUSVIDE_BONJOUR_NAME: 'a.b' })).toThrow(
			'DNS label escaping',
		)

		for (const character of ['\n', '\u007F', '\u0085']) {
			expect(() =>
				parseConfig({ NODE_ENV: 'production', SOUSVIDE_BONJOUR_NAME: `a${character}b` }),
			).toThrow('control characters')
		}
	})

	it('warns and drops Bonjour on in development, including after a field validation error', () => {
		const warning = spyOn(console, 'warn').mockImplementation(() => {
			/* Silence the expected warnings. */
		})

		try {
			expect(parseConfig({ SOUSVIDE_ENABLE_BONJOUR: 'on' }).SOUSVIDE_ENABLE_BONJOUR).toBe('off')
			expect(
				parseConfig({
					SOUSVIDE_ENABLE_BONJOUR: 'on',
					SOUSVIDE_PUBLIC_ORIGIN: 'invalid',
				}).SOUSVIDE_ENABLE_BONJOUR,
			).toBe('off')
			expect(warning).toHaveBeenCalledWith(expect.stringContaining('SOUSVIDE_ENABLE_BONJOUR'))
		} finally {
			warning.mockRestore()
		}
	})
})
