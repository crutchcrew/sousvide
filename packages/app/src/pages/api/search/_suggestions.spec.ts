import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import * as discovery from '#/features/search/server/discovery'
import { LIMITS } from '#/server/limits'
import type { User } from '#/server/user'
import { userFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './suggestions'

type Suggestions = Mock<typeof discovery.searchSuggestions>

async function call(query: string, clientAddress: string, user: User | null = null) {
	const request = new Request(`https://video.example/api/search/suggestions${query}`)

	// oxlint-disable-next-line eslint/new-cap
	const response = await GET(apiContextStub(request, { clientAddress, locals: { user } }))

	return response
}

describe('GET /api/search/suggestions', () => {
	let suggestions: Suggestions

	beforeEach(() => {
		suggestions = spyOn(discovery, 'searchSuggestions').mockResolvedValue(['cats', 'cats and dogs'])
	})

	afterEach(() => {
		suggestions.mockRestore()
	})

	it('answers the trimmed query with its suggestions', async () => {
		const response = await call('?q=%20cat%20', '192.0.2.10')

		expect(response.status).toBe(200)
		expect(await response.json()).toEqual({ query: 'cat', suggestions: ['cats', 'cats and dogs'] })
		expect(suggestions).toHaveBeenCalledWith('cat')
	})

	it('answers an empty query with an empty list and no upstream call', async () => {
		const response = await call('?q=%20%20', '192.0.2.11')

		expect(await response.json()).toEqual({ query: '', suggestions: [] })
		expect(suggestions).not.toHaveBeenCalled()
	})

	it('answers 400 BAD_REQUEST without q', async () => {
		const response = await call('', '192.0.2.12')

		expect(response.status).toBe(400)
		expect(await response.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } })
	})

	it('answers 400 BAD_REQUEST for a query over 200 characters', async () => {
		const response = await call(`?q=${'a'.repeat(201)}`, '192.0.2.13')

		expect(response.status).toBe(400)
		expect(suggestions).not.toHaveBeenCalled()
	})

	describe('when YouTube fails', () => {
		let logged: Mock<typeof invariant.error>

		beforeEach(() => {
			logged = spyOn(invariant, 'error').mockImplementation(() => {
				// The failure is expected; keep the test output quiet.
			})
		})

		afterEach(() => {
			logged.mockRestore()
		})

		it('answers 502 UPSTREAM', async () => {
			suggestions.mockRejectedValue(new Error('circuit open'))

			const response = await call('?q=cats', '192.0.2.14')

			expect(response.status).toBe(502)
			expect(await response.json()).toMatchObject({ error: { code: 'UPSTREAM' } })
		})
	})

	describe('when the bucket is exhausted', () => {
		const aliceUser = userFactory.build({ displayName: 'Alice' })
		let clock: Mock<typeof Date.now>
		let now = 9_000_000

		beforeEach(() => {
			now += 3_600_000
			clock = spyOn(Date, 'now').mockImplementation(() => now)
		})

		afterEach(() => {
			clock.mockRestore()
		})

		it('answers 429 with Retry-After, then recovers', async () => {
			const statuses: number[] = []

			for (let index = 0; index < LIMITS.search.capacity; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await call('?q=cats', '192.0.2.20', aliceUser)

				statuses.push(response.status)
			}

			const limited = await call('?q=cats', '192.0.2.20', aliceUser)

			expect(statuses.every((status) => status === 200)).toBe(true)
			expect(limited.status).toBe(429)
			expect(limited.headers.get('Retry-After')).toBe('2')
			expect(await limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })

			now += 2000

			const recovered = await call('?q=cats', '192.0.2.20', aliceUser)

			expect(recovered.status).toBe(200)
		})
	})
})
