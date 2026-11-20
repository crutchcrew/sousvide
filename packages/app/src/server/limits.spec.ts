import { file } from 'bun'
import { describe, expect, it } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// Bun has no RSS reading of its own.
import { memoryUsage } from 'node:process'

import { type } from 'arktype'

import { HttpError, parseJson } from './http'
import {
	checkLimits,
	clientIp,
	createRateLimiter,
	ipKey,
	ipKey48,
	LIMITS,
	pairingStartChecks,
	readBodyLimited,
	saveBodyLimited,
	signInAccountChecks,
	signInIpChecks,
	subjectGroup,
} from './limits'

const rule = { capacity: 3, refillPerSec: 1 }

const MB = 1024 * 1024

/** A body generated on demand, so the test itself never holds more than one chunk. */
function generatedBody(totalMb: number, pulled: { chunks: number }): Request {
	const chunk = new Uint8Array(MB)

	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (pulled.chunks >= totalMb) {
				controller.close()

				return
			}

			pulled.chunks += 1
			controller.enqueue(chunk)
		},
	})

	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	return new Request('http://x', { method: 'POST', body, duplex: 'half' } as RequestInit)
}

describe('limits', () => {
	describe('group bucket cap', () => {
		it('caps one group without rejecting another group or existing buckets', () => {
			const limiter = createRateLimiter(() => 0, 10, 2)
			expect(limiter.take('a', rule, 'full')).toEqual({ allowed: true })
			expect(limiter.take('b', rule, 'full')).toEqual({ allowed: true })
			expect(limiter.take('c', rule, 'full')).toEqual({ allowed: false, retryAfter: 5 })
			expect(limiter.take('d', rule, 'other')).toEqual({ allowed: true })
			expect(limiter.take('a', rule, 'full')).toEqual({ allowed: true })
			expect(limiter.size).toBe(3)
		})

		it('sweeping idle buckets frees group capacity and retains active group counts', () => {
			let time = 0
			const limiter = createRateLimiter(() => time, 10, 2)
			const slow = { capacity: 3, refillPerSec: 1 / 120 }
			limiter.take('idle', rule, 'group')
			limiter.take('active', slow, 'group')
			expect(limiter.take('new', rule, 'group')).toMatchObject({ allowed: false })
			time = 1000
			expect(limiter.take('new', rule, 'group')).toEqual({ allowed: true })
			expect(limiter.take('overflow', rule, 'group')).toMatchObject({ allowed: false })
			time = 240_000
			expect(limiter.take('fresh', slow, 'group')).toEqual({ allowed: true })
			expect(limiter.take('fresh2', slow, 'group')).toEqual({ allowed: true })
			expect(limiter.take('fresh3', slow, 'group')).toMatchObject({ allowed: false })
		})
	})

	describe('clientIp', () => {
		// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
		const request = (xff?: string) =>
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			new Request('http://x', { headers: xff ? { 'x-forwarded-for': xff } : {} })

		it('uses the socket address without a trusted proxy', () => {
			expect(clientIp(request('9.9.9.9'), '1.2.3.4', [])).toBe('1.2.3.4')
		})

		it('ignores X-Forwarded-For from an untrusted peer', () => {
			expect(clientIp(request('9.9.9.9'), '1.2.3.4', ['10.0.0.1'])).toBe('1.2.3.4')
		})

		it('reads the forwarded client when the peer is trusted', () => {
			expect(clientIp(request('9.9.9.9'), '10.0.0.1', ['10.0.0.1'])).toBe('9.9.9.9')
		})

		it('takes the first untrusted hop from the right, not a spoofed prefix', () => {
			const trusted = ['10.0.0.0/8']
			expect(clientIp(request('6.6.6.6, 9.9.9.9, 10.1.1.1'), '10.0.0.2', trusted)).toBe('9.9.9.9')
		})

		it('falls back to the peer without a usable header', () => {
			expect(clientIp(request(), '10.0.0.1', ['10.0.0.0/8'])).toBe('10.0.0.1')
			expect(clientIp(request('garbage'), '10.0.0.1', ['10.0.0.0/8'])).toBe('10.0.0.1')
		})

		it('matches IPv6 peers, CIDRs and mapped IPv4 peers', () => {
			expect(clientIp(request('2001:db8::5'), '::1', ['::1'])).toBe('2001:db8::5')
			expect(clientIp(request('9.9.9.9'), 'fd12::1', ['fd00::/8'])).toBe('9.9.9.9')
			expect(clientIp(request('9.9.9.9'), '::ffff:10.0.0.1', ['10.0.0.0/8'])).toBe('9.9.9.9')
		})
	})

	describe('body limits', () => {
		it('readBodyLimited returns a body within the limit', async () => {
			const request = new Request('http://x', { method: 'POST', body: 'hello' })
			expect(new TextDecoder().decode(await readBodyLimited(request, 10))).toBe('hello')
		})

		it('readBodyLimited rejects a declared length over the limit', async () => {
			let cancelled = false

			const request = new Request('http://x', {
				method: 'POST',
				headers: { 'Content-Length': '11' },
				body: new ReadableStream({
					async cancel() {
						await Promise.resolve()
						cancelled = true
						throw new Error('Cancellation failed')
					},
				}),
			})

			expect(await readBodyLimited(request, 5).catch((error) => error)).toMatchObject({
				status: 413,
			})
			expect(cancelled).toBe(true)
		})

		it('parseJson caps streamed bodies without Content-Length', async () => {
			const request = new Request('http://x', {
				method: 'POST',
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode('{"seconds":1}'))
						controller.close()
					},
				}),
			})

			expect(request.headers.has('content-length')).toBe(false)
			expect(
				await parseJson(request, type({ seconds: 'number' }), { maxBytes: 5 }).catch(
					(error) => error,
				),
			).toMatchObject({
				status: 413,
				code: 'BODY_TOO_LARGE',
			})
		})

		it('parseJson preserves JSON parsing and schema validation', async () => {
			const schema = type({ seconds: 'number >= 0' })

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const parse = (body: string) =>
				parseJson(new Request('http://x', { method: 'POST', body }), schema, { maxBytes: 100 })

			expect(await parse('{"seconds":1}')).toEqual({ seconds: 1 })
			expect(await parse('{').catch((error) => error)).toMatchObject({
				status: 400,
				code: 'INVALID_JSON',
			})
			expect(await parse('{"seconds":-1}').catch((error) => error)).toMatchObject({
				status: 400,
				code: 'INVALID_BODY',
			})
		})

		it('a 300 MB upload is cut off at 200 MB with bounded memory', async () => {
			const path = join(tmpdir(), `limits-${crypto.randomUUID()}`)
			const pulled = { chunks: 0 }
			const before = memoryUsage().rss

			try {
				const result = await saveBodyLimited(generatedBody(300, pulled), 200 * MB, path).catch(
					(error) => error,
				)

				expect(result).toBeInstanceOf(HttpError)
				expect(result).toMatchObject({ status: 413 })
				expect(pulled.chunks).toBeLessThan(215)
				expect(file(path).size).toBeLessThanOrEqual(200 * MB)
				expect(memoryUsage().rss - before).toBeLessThan(120 * MB)
			} finally {
				await file(path).delete()
			}
		})
	})

	describe('ipKey48', () => {
		it('collapses every /64 of a /48 to one key, and leaves IPv4 alone', () => {
			expect(ipKey48('2001:db8:abcd:1::1')).toBe(ipKey48('2001:db8:abcd:ffff:1:2:3:4'))
			expect(ipKey48('2001:db8:abcd:1::1')).not.toBe(ipKey48('2001:db8:abce:1::1'))
			expect(ipKey48('2001:db8:abcd:1::1')).toBe('2001:db8:abcd::/48')
			expect(ipKey('2001:db8:abcd:1::1')).not.toBe(ipKey('2001:db8:abcd:2::1'))
			expect(ipKey48('203.0.113.7')).toBe('203.0.113.7')
			expect(ipKey48('::ffff:203.0.113.7')).toBe('203.0.113.7')
		})

		it('sign-in checks add the /48 buckets only for IPv6', () => {
			expect(signInIpChecks('203.0.113.7')).toHaveLength(1)
			expect(signInIpChecks('2001:db8:abcd:1::1')).toHaveLength(2)
			expect(signInAccountChecks('2001:db8:abcd:1::1', 'alice')).toHaveLength(2)
			expect(signInIpChecks('2001:db8:abcd:1::1').at(1)?.[0]).toBe(
				signInIpChecks('2001:db8:abcd:9::1').at(1)?.[0],
			)
		})
	})

	describe('pairingStartChecks', () => {
		it('adds the /48 bucket only for IPv6', () => {
			expect(pairingStartChecks('203.0.113.7')).toHaveLength(1)
			expect(pairingStartChecks('2001:db8:abcd:1::1').map(([key]) => key)).toEqual([
				'ip:2001:db8:abcd:1::/64:pairing',
				'ip:2001:db8:abcd::/48:pairing',
			])
		})

		it('stops a /48 that asks for codes from a new /64 each time, and no other /48', () => {
			const starts = Array.from({ length: LIMITS.pairing48.capacity + 1 }, (_, subnet) =>
				checkLimits(...pairingStartChecks(`2001:db8:501:${subnet.toString(16)}::1`)),
			)

			expect(starts.slice(0, -1).every((retryAfter) => retryAfter === null)).toBe(true)
			expect(starts.at(-1)).toBeGreaterThan(0)
			expect(checkLimits(...pairingStartChecks('2001:db8:502:1::1'))).toBeNull()
		})
	})

	describe('bucket groups', () => {
		it('sign-in checks share the group across /64s but isolate other /48s', () => {
			for (let i = 0; i < 500; i += 1) {
				expect(
					checkLimits(...signInAccountChecks('2001:db8:403:1::1', `group-test-${i}`)),
				).toBeNull()
			}

			expect(checkLimits(...signInAccountChecks('2001:db8:403:2::1', 'another'))).toBe(5)
			expect(checkLimits(...signInAccountChecks('2001:db8:404:1::1', 'another'))).toBeNull()
			expect(checkLimits(...signInAccountChecks('2001:db8:403:1::1', 'group-test-0'))).toBeNull()
		})

		it('request groups use the network for anonymous clients and the subject for users', () => {
			const request = new Request('http://x')
			expect(subjectGroup(null, request, '2001:db8:abcd:1::1')).toBe('ip:2001:db8:abcd::/48')
			expect(subjectGroup(null, request, '2001:db8:abcd:2::1')).toBe('ip:2001:db8:abcd::/48')
			expect(subjectGroup(null, request, '2001:db8:abce:1::1')).toBe('ip:2001:db8:abce::/48')
			expect(subjectGroup(null, request, '203.0.113.7')).toBe('ip:203.0.113.7')
			expect(subjectGroup({ id: 'alice' }, request, '2001:db8:abcd:1::1')).toBe('user:alice')
		})
	})
})
