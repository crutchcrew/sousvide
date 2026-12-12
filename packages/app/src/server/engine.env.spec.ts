import { env, spawnSync } from 'bun'
import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

/*
 * Config.ts and engine.ts read the environment once, at import, so these cases run a fresh Bun with
 * the environment the engine would give its child.
 */

const SECRET = 'f'.repeat(64)

const derivedConfig = type({ https: 'boolean', 'hsts?': 'string' })

/** What `script` prints when a fresh Bun runs it. */
function printed(script: string, environment: Record<string, string>): string {
	const result = spawnSync({
		cmd: ['bun', '-e', script],
		env: { PATH: env.PATH ?? '', ...environment },
	})

	return result.stdout.toString()
}

function derived(environment: Record<string, string>): typeof derivedConfig.infer {
	return derivedConfig.assert(
		JSON.parse(
			printed(
				"const { config } = await import('./src/server/config.ts'); console.log(JSON.stringify({ https: config.https, hsts: config.hsts }))",
				environment,
			),
		),
	)
}

function clientIp(headers: Record<string, string>): string {
	const request = `new Request('http://localhost/', { headers: ${JSON.stringify(headers)} })`
	const script = `const { clientIp } = await import('./src/server/limits.ts'); console.log(JSON.stringify(clientIp(${request}, '127.0.0.1')))`

	return type('string').assert(
		JSON.parse(
			printed(script, { SOUSVIDE_ENGINE_SECRET: SECRET, SOUSVIDE_TRUST_PROXY: '127.0.0.1,::1' }),
		),
	)
}

describe('behind sousvide-engine', () => {
	it('is HTTPS when the engine terminates TLS, and leaves HSTS to it', () => {
		expect(derived({ SOUSVIDE_ENGINE_SECRET: SECRET, SOUSVIDE_ENGINE_TLS: 'on' })).toEqual({
			https: true,
		})
		expect(
			derived({
				SOUSVIDE_ENGINE_SECRET: SECRET,
				SOUSVIDE_PUBLIC_ORIGIN: 'https://svid.example.com',
			}),
		).toEqual({ https: true })
	})

	it('keeps plain HTTP when the engine serves plain HTTP', () => {
		expect(derived({ SOUSVIDE_ENGINE_SECRET: SECRET })).toEqual({ https: false })
	})

	it('ignores SOUSVIDE_ENGINE_TLS without the engine, and keeps sending HSTS itself', () => {
		expect(derived({ SOUSVIDE_ENGINE_TLS: 'on' })).toEqual({ https: false })
		expect(derived({ SOUSVIDE_PUBLIC_ORIGIN: 'https://svid.example.com' })).toEqual({
			https: true,
			hsts: 'max-age=31536000',
		})
	})

	it('reads the client the engine resolved only from requests that carry its secret', () => {
		expect(clientIp({ 'x-forwarded-for': '9.9.9.9', 'x-sousvide-engine': SECRET })).toBe('9.9.9.9')
		// Another local process can't pose as a client
		expect(clientIp({ 'x-forwarded-for': '9.9.9.9' })).toBe('127.0.0.1')
		expect(clientIp({ 'x-forwarded-for': '9.9.9.9', 'x-sousvide-engine': 'guess' })).toBe(
			'127.0.0.1',
		)
	})
})
