import { describe, expect, it } from 'bun:test'

import { MIN_CHANNELS } from '../src/constants'
import { type Blocklist, BLOCKLIST_KEY, refreshBlocklist, UPSTREAM_URL } from './blocklist'
import { memoryStore, upstreamList } from './testing'

const now = new Date('2026-12-25T11:30:00Z')

function answering(body: string | null, init?: ResponseInit) {
	const requests: { url: string; ifNoneMatch: string | null }[] = []

	async function fetchList(url: string, request?: RequestInit): Promise<Response> {
		requests.push({ url, ifNoneMatch: new Headers(request?.headers).get('if-none-match') })

		return new Response(await Promise.resolve(body), init)
	}

	return { requests, fetch: fetchList }
}

// The message a refresh rejects with, or null when it resolves
async function failureOf(refresh: Promise<unknown>): Promise<string | null> {
	try {
		await refresh
	} catch (error) {
		return error instanceof Error ? error.message : 'rejected with a non-Error value'
	}

	return null
}

describe('refreshBlocklist', () => {
	it('stores the channel ids as attributed JSON, without comments and malformed lines', async () => {
		const { store, entries } = memoryStore()
		const list = upstreamList(MIN_CHANNELS)

		const upstream = answering(`${list.text}\r\n@handle\r\nUCshort\r\n`, {
			headers: { etag: '"one"' },
		})

		expect(await refreshBlocklist(store, { fetch: upstream.fetch, now })).toEqual({
			changed: true,
			count: MIN_CHANNELS,
			previous: null,
		})
		expect(upstream.requests).toEqual([{ url: UPSTREAM_URL, ifNoneMatch: null }])

		const stored = entries.get(BLOCKLIST_KEY)

		const expected: Blocklist = {
			name: 'AiSList',
			homepage: 'https://aisloplist.com',
			source: 'https://github.com/Override92/AiSList',
			license: 'CC BY-NC 4.0',
			updatedAt: '2026-12-25T11:30:00.000Z',
			count: MIN_CHANNELS,
			channelIds: list.ids,
		}

		expect(JSON.parse(stored?.value ?? '')).toEqual(expected)
		expect(stored?.metadata).toEqual({ etag: '"one"', count: MIN_CHANNELS })
	})

	it('asks only for changes and writes nothing without one', async () => {
		const { store, entries } = memoryStore({ etag: '"one"', count: MIN_CHANNELS })
		const upstream = answering(null, { status: 304 })

		expect(await refreshBlocklist(store, { fetch: upstream.fetch })).toEqual({ changed: false })
		expect(upstream.requests).toEqual([{ url: UPSTREAM_URL, ifNoneMatch: '"one"' }])
		expect(entries.get(BLOCKLIST_KEY)?.value).toBe('stored')
	})

	it('keeps the stored list when upstream fails', async () => {
		const { store, entries } = memoryStore({ etag: '"one"', count: MIN_CHANNELS })
		const { fetch } = answering('', { status: 503 })

		expect(await failureOf(refreshBlocklist(store, { fetch }))).toBe('AiSList answered 503')
		expect(entries.get(BLOCKLIST_KEY)?.value).toBe('stored')
	})

	it('refuses a first list below the minimum', async () => {
		const { store, entries } = memoryStore()
		const { fetch } = answering(upstreamList(MIN_CHANNELS - 1).text)

		expect(await failureOf(refreshBlocklist(store, { fetch }))).toContain('too short')
		expect(entries.size).toBe(0)
	})

	it('takes a list a tenth shorter and refuses a shorter one', async () => {
		const { store, entries } = memoryStore({ etag: '"one"', count: 2000 })
		const short = answering(upstreamList(1799).text)

		expect(await failureOf(refreshBlocklist(store, { fetch: short.fetch }))).toBe(
			'AiSList of 1799 channels is too short, the stored one has 2000',
		)
		expect(entries.get(BLOCKLIST_KEY)?.value).toBe('stored')

		const enough = answering(upstreamList(1800).text)

		expect(await refreshBlocklist(store, { fetch: enough.fetch })).toEqual({
			changed: true,
			count: 1800,
			previous: 2000,
		})
	})
})
