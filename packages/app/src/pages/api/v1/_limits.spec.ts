import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'

import * as read from '#/features/comments/server/read'
import * as library from '#/features/library/server/library'
import * as discovery from '#/features/search/server/discovery'
import * as load from '#/features/search/server/load'
import { GET as nativeSuggestions } from '#/pages/api/search/suggestions'
import { checkLimits, LIMITS, subjectGroup, subjectKey } from '#/server/limits'
import type { User } from '#/server/user'
import { userFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { POST as markWatched } from './auth/history/[id]'
import { GET as comments } from './comments/[id]'
import { GET as search } from './search'
import { GET as suggestions } from './search/suggestions'

const ADDRESS = '203.0.113.40'

const VIDEO_ID = 'dQw4w9WgXcQ'

interface Caller {
	user: User | null
	scopes?: string[]
}

function context(path: string, { user, scopes }: Caller, method = 'GET') {
	const request = new Request(`https://sousvide.test/api/v1/${path}`, { method })

	return {
		request,
		url: new URL(request.url),
		clientAddress: ADDRESS,
		params: { id: VIDEO_ID },
		locals: { user, apiToken: scopes === undefined ? null : { id: 'token', scopes } },
	}
}

async function sendSearch(caller: Caller): Promise<Response> {
	const response = await search(context('search?q=cats', caller), true, true)

	return response
}

async function sendSuggestions(caller: Caller): Promise<Response> {
	const response = await suggestions(context('search/suggestions?q=cats', caller), true, true)

	return response
}

async function sendNativeSuggestions({ user }: Caller): Promise<Response> {
	const request = new Request('https://sousvide.test/api/search/suggestions?q=cats')
	const response = await nativeSuggestions(apiContextStub(request, { locals: { user } }))

	return response
}

async function sendComments(caller: Caller): Promise<Response> {
	const response = await comments(context(`comments/${VIDEO_ID}`, caller), true, true)

	return response
}

async function sendWatch(caller: Caller): Promise<Response> {
	const response = await markWatched(context(`auth/history/${VIDEO_ID}`, caller, 'POST'), true)

	return response
}

/* Sends as many requests as the bucket's burst holds, and answers the statuses seen. */
async function spend(
	capacity: number,
	send: (caller: Caller) => Promise<Response>,
	caller: Caller,
): Promise<number[]> {
	const statuses = new Set<number>()

	for (let sent = 0; sent < capacity; sent += 1) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- The requests spend one bucket in order.
		const response = await send(caller)
		statuses.add(response.status)
	}

	return [...statuses]
}

async function refusal(response: Response) {
	return {
		status: response.status,
		body: await response.json(),
		retryAfter: Number(response.headers.get('Retry-After')) > 0,
	}
}

const REFUSED = {
	status: 429,
	body: { error: 'Too many requests. Try again later' },
	retryAfter: true,
}

describe('/api/v1 limits', () => {
	beforeEach(() => {
		/* A frozen clock refills nothing, so the burst is exactly the rule's capacity. */
		setSystemTime(new Date('2026-11-14T12:00:00Z'))
	})

	afterEach(() => {
		setSystemTime()
		mock.restore()
	})

	describe('GET /api/v1/search', () => {
		beforeEach(() => {
			spyOn(load, 'loadSearchItems').mockResolvedValue([])
		})

		/*
		 * The native side is the search page's own check (`pages/search.astro`), which
		 * `GET /api/search` declares as well.
		 */
		it.each([
			{ who: 'a signed-in user', user: userFactory.build({ id: 'limitsSearchUser' }) },
			{ who: 'an anonymous address', user: null },
		])('spends the search page bucket of $who', async ({ user }) => {
			const { request } = context('search?q=cats', { user })
			const statuses = await spend(LIMITS.search.capacity, sendSearch, { user })

			const page = checkLimits([
				`${subjectKey(user, request, ADDRESS)}:search`,
				LIMITS.search,
				subjectGroup(user, request, ADDRESS),
			])

			const next = await sendSearch({ user })

			expect({ statuses, page: page !== null, next: await refusal(next) }).toEqual({
				statuses: [200],
				page: true,
				next: REFUSED,
			})
		})
	})

	describe('GET /api/v1/search/suggestions', () => {
		beforeEach(() => {
			spyOn(discovery, 'searchSuggestions').mockResolvedValue([])
		})

		it('is refused once the native route has spent the suggestions bucket, and the reverse', async () => {
			const alice = { user: userFactory.build({ id: 'limitsSuggestAli' }) }
			const bob = { user: userFactory.build({ id: 'limitsSuggestBob' }) }

			const nativeFirst = await spend(LIMITS.search.capacity, sendNativeSuggestions, alice)
			const compatFirst = await spend(LIMITS.search.capacity, sendSuggestions, bob)
			const compatNext = await sendSuggestions(alice)
			const nativeNext = await sendNativeSuggestions(bob)

			expect({
				spent: [nativeFirst, compatFirst],
				compatNext: await refusal(compatNext),
				nativeNext: nativeNext.status,
			}).toEqual({ spent: [[200], [200]], compatNext: REFUSED, nativeNext: 429 })
		})
	})

	describe('GET /api/v1/comments/:id', () => {
		beforeEach(() => {
			spyOn(read, 'readComments').mockResolvedValue({
				videoId: VIDEO_ID,
				commentCount: null,
				comments: [],
				continuation: null,
			})
		})

		/* The native side is the check of the native comments route, keyed `<subject>:comments`. */
		it('spends the bucket of the native comments route', async () => {
			const user = userFactory.build({ id: 'limitsCommentUsr' })
			const statuses = await spend(LIMITS.search.capacity, sendComments, { user })
			const native = checkLimits([`user:${user.id}:comments`, LIMITS.search, `user:${user.id}`])
			const next = await sendComments({ user })

			expect({ statuses, native: native !== null, next: await refusal(next) }).toEqual({
				statuses: [200],
				native: true,
				next: REFUSED,
			})
		})
	})

	describe('POST /api/v1/auth/history/:id', () => {
		beforeEach(() => {
			spyOn(library, 'addVideo').mockImplementation(() => {
				throw new Error('The command is not this spec’s subject')
			})
		})

		/* The native side is the check of the native history and progress writes, keyed `user:<id>:progress`. */
		it('is refused once the native history writes have spent the progress bucket', async () => {
			const user = userFactory.build({ id: 'limitsHistoryUsr' })

			const native = Array.from({ length: LIMITS.progress.capacity }, () =>
				checkLimits([`user:${user.id}:progress`, LIMITS.progress, `user:${user.id}`]),
			)

			const response = await sendWatch({ user })

			expect({
				native: [...new Set(native)],
				cache: response.headers.get('Cache-Control'),
				next: await refusal(response),
			}).toEqual({ native: [null], cache: 'no-store', next: REFUSED })
		})

		it('spends nothing for a request the scope check refuses', async () => {
			const user = userFactory.build({ id: 'limitsHistoryScp' })
			const scoped = { user, scopes: ['GET:feed'] }
			const statuses = await spend(LIMITS.progress.capacity + 1, sendWatch, scoped)

			expect({
				statuses,
				left: checkLimits([`user:${user.id}:progress`, LIMITS.progress, `user:${user.id}`]),
			}).toEqual({ statuses: [403], left: null })
		})
	})
})
