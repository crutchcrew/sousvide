import { describe, expect, it } from 'bun:test'

import { engine, engineOwns, engineTrust } from './engine'

const SECRET = 'f'.repeat(64)

const behind = engineTrust(SECRET)

const alone = engineTrust()

function request(headers: Record<string, string> = {}): Request {
	return new Request('http://localhost:7677/', { headers })
}

describe('engine', () => {
	it('names the features the engine owns', () => {
		expect(engineOwns('proxy', new Set(['proxy', 'jobs:cache-prune']))).toBe(true)
		expect(engineOwns('jobs:cache-prune', new Set(['proxy', 'jobs:cache-prune']))).toBe(true)
		expect(engineOwns('images', new Set(['proxy']))).toBe(false)
		// Without SOUSVIDE_ENGINE_OWNS the engine owns nothing
		expect(engineOwns('proxy')).toBe(false)
	})

	it('runs behind the engine only with a secret', () => {
		expect(behind.behind).toBe(true)
		expect(alone.behind).toBe(false)
		// The test environment has no engine
		expect(engine.behind).toBe(false)
	})

	it('recognizes requests that carry the secret', () => {
		expect(behind.fromEngine(request({ 'x-sousvide-engine': SECRET }))).toBe(true)
		expect(behind.fromEngine(request({ 'x-sousvide-engine': 'guess' }))).toBe(false)
		expect(behind.fromEngine(request())).toBe(false)
		// Without the engine no request is from it, whatever it sends
		expect(alone.fromEngine(request({ 'x-sousvide-engine': '' }))).toBe(false)
	})

	it('trusts forwarding headers without the engine, and behind it only with the secret', () => {
		expect(alone.forwardingTrusted(request({ 'x-forwarded-for': '9.9.9.9' }))).toBe(true)
		expect(behind.forwardingTrusted(request({ 'x-sousvide-engine': SECRET }))).toBe(true)
		// Another local process can't pose as a client
		expect(behind.forwardingTrusted(request({ 'x-forwarded-for': '9.9.9.9' }))).toBe(false)
	})

	it('reads the forwarded scheme only from the engine', () => {
		const forwarded = { 'x-sousvide-engine': SECRET, 'x-forwarded-proto': 'https' }

		expect(behind.forwardedProtocol(request(forwarded))).toBe('https:')
		expect(behind.forwardedProtocol(request({ ...forwarded, 'x-forwarded-proto': 'http' }))).toBe(
			'http:',
		)
		expect(
			behind.forwardedProtocol(request({ ...forwarded, 'x-forwarded-proto': 'gopher' })),
		).toBeNull()
		expect(behind.forwardedProtocol(request({ 'x-forwarded-proto': 'https' }))).toBeNull()
		expect(alone.forwardedProtocol(request({ 'x-forwarded-proto': 'https' }))).toBeNull()
	})

	it('marks the engine’s health probes', () => {
		expect(
			behind.isEngineProbe(request({ 'x-sousvide-engine': SECRET, 'x-sousvide-probe': '1' })),
		).toBe(true)
		expect(behind.isEngineProbe(request({ 'x-sousvide-probe': '1' }))).toBe(false)
		expect(alone.isEngineProbe(request({ 'x-sousvide-probe': '1' }))).toBe(false)
	})

	it('reads the limit keys the engine spent only from the engine', () => {
		const spent = 'user:u1:progress,ip:1.2.3.4:signin:a%2Cb%20%C3%A9,%E0%A4%A'

		expect(
			behind.spentKeys(request({ 'x-sousvide-engine': SECRET, 'x-sousvide-spent': spent })),
		).toEqual(new Set(['user:u1:progress', 'ip:1.2.3.4:signin:a,b é']))
		expect(behind.spentKeys(request({ 'x-sousvide-engine': SECRET }))).toBeNull()
		// A client's copy counts for nothing, behind the engine or not
		expect(behind.spentKeys(request({ 'x-sousvide-spent': 'user:u1:progress' }))).toBeNull()
		expect(
			alone.spentKeys(request({ 'x-sousvide-engine': '', 'x-sousvide-spent': 'user:u1:progress' })),
		).toBeNull()
	})
})
