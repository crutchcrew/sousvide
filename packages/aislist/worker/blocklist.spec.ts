import { describe, expect, it } from 'bun:test'

import { MIN_CHANNELS } from '../src/constants'
import {
	type Blocklist,
	BLOCKLIST_KEY,
	type BlocklistMetadata,
	type ListBucket,
	refreshBlocklist,
	UPSTREAM_URL,
} from './blocklist'

const now = new Date('2026-12-25T11:30:00Z')

interface StoredObject {
	value: string
	httpMetadata?: Parameters<ListBucket['put']>[2]['httpMetadata']
	customMetadata: BlocklistMetadata
}

interface MemoryBucket {
	bucket: ListBucket
	objects: Map<string, StoredObject>
}

/** A bucket in memory, holding `'stored'` as the list when given its metadata. */
function memoryBucket(customMetadata?: BlocklistMetadata): MemoryBucket {
	const objects = new Map<string, StoredObject>()

	if (customMetadata !== undefined) {
		objects.set(BLOCKLIST_KEY, { value: 'stored', customMetadata })
	}

	const bucket: ListBucket = {
		head: async (key) => objects.get(key) ?? null,
		put: async (key, value, options) => {
			await Promise.resolve()
			objects.set(key, { value, ...options })
		},
	}

	return { bucket, objects }
}

interface UpstreamList {
	ids: string[]
	text: string
}

/** An upstream file of `count` channels under a comment header. */
function upstreamList(count: number): UpstreamList {
	const ids = Array.from({ length: count }, (_, index) => `UC${`${index}`.padStart(22, '0')}`)

	return {
		ids,
		text: ['! Title: AISList', '! - UCxxxxxxxxxxxxxxxxxxxxxx', '!', ...ids].join('\r\n'),
	}
}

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
		const { bucket, objects } = memoryBucket()
		const list = upstreamList(MIN_CHANNELS)

		const upstream = answering(`${list.text}\r\n@handle\r\nUCshort\r\n`, {
			headers: { etag: '"one"' },
		})

		expect(await refreshBlocklist(bucket, { fetch: upstream.fetch, now })).toEqual({
			changed: true,
			count: MIN_CHANNELS,
			previous: null,
		})
		expect(upstream.requests).toEqual([{ url: UPSTREAM_URL, ifNoneMatch: null }])

		const stored = objects.get(BLOCKLIST_KEY)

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
		expect(stored?.customMetadata).toEqual({ count: `${MIN_CHANNELS}`, upstreamEtag: '"one"' })
		expect(stored?.httpMetadata).toEqual({
			contentType: 'application/json; charset=utf-8',
			cacheControl: 'public, max-age=3600',
		})
	})

	it('asks only for changes and writes nothing without one', async () => {
		const { bucket, objects } = memoryBucket({ count: `${MIN_CHANNELS}`, upstreamEtag: '"one"' })
		const upstream = answering(null, { status: 304 })

		expect(await refreshBlocklist(bucket, { fetch: upstream.fetch })).toEqual({ changed: false })
		expect(upstream.requests).toEqual([{ url: UPSTREAM_URL, ifNoneMatch: '"one"' }])
		expect(objects.get(BLOCKLIST_KEY)?.value).toBe('stored')
	})

	it('keeps the stored list when upstream fails', async () => {
		const { bucket, objects } = memoryBucket({ count: `${MIN_CHANNELS}`, upstreamEtag: '"one"' })
		const { fetch } = answering('', { status: 503 })

		expect(await failureOf(refreshBlocklist(bucket, { fetch }))).toBe('AiSList answered 503')
		expect(objects.get(BLOCKLIST_KEY)?.value).toBe('stored')
	})

	it('refuses a first list below the minimum', async () => {
		const { bucket, objects } = memoryBucket()
		const { fetch } = answering(upstreamList(MIN_CHANNELS - 1).text)

		expect(await failureOf(refreshBlocklist(bucket, { fetch }))).toContain('too short')
		expect(objects.size).toBe(0)
	})

	it('takes a list a tenth shorter and refuses a shorter one', async () => {
		const { bucket, objects } = memoryBucket({ count: '2000', upstreamEtag: '"one"' })
		const short = answering(upstreamList(1799).text)

		expect(await failureOf(refreshBlocklist(bucket, { fetch: short.fetch }))).toBe(
			'AiSList of 1799 channels is too short, the stored one has 2000',
		)
		expect(objects.get(BLOCKLIST_KEY)?.value).toBe('stored')

		const enough = answering(upstreamList(1800).text)

		expect(await refreshBlocklist(bucket, { fetch: enough.fetch })).toEqual({
			changed: true,
			count: 1800,
			previous: 2000,
		})
	})
})
