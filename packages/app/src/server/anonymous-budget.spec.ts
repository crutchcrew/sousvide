import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { TICKET_HEADER } from '../lib/ticket'
import { anonymousBudgetDenial } from './anonymous-budget'
import { tickets } from './auth/token-service'
import { clientKey, LIMITS } from './limits'

const aliceUser = userFactory.build({ displayName: 'Alice' })

const VIDEO = 'dQw4w9WgXcQ'

interface Caller {
	ip: string
	user?: typeof aliceUser
	publicMode?: boolean
	ticket?: string
}

function budget(path: string, { ip, user, publicMode, ticket }: Caller): Response | null {
	const url = new URL(`http://localhost${path}`)

	return anonymousBudgetDenial({
		request: new Request(url, { headers: ticket === undefined ? {} : { [TICKET_HEADER]: ticket } }),
		url,
		user: user ?? null,
		clientAddress: ip,
		publicMode: publicMode ?? true,
	})
}

/** The ticket the watch page mints for `videoId` and the client at `ip`. */
function ticketFor(videoId: string, ip: string): string {
	return tickets.signTicket(videoId, clientKey(new Request('http://localhost/'), ip))
}

/** How many requests in a row pass before the first 429. */
function passesBeforeLimit(path: string, caller: Caller): number {
	const limit = LIMITS.anonymousPages.capacity * 2

	for (let count = 0; count < limit; count += 1) {
		if (budget(path, caller) !== null) {
			return count
		}
	}

	return limit
}

describe('anonymousBudgetDenial', () => {
	let now = 2_000_000_000_000
	let clock: Mock<typeof Date.now>

	beforeAll(() => {
		clock = spyOn(Date, 'now').mockImplementation(() => now)
	})

	afterAll(() => {
		clock.mockRestore()
	})

	beforeEach(() => {
		/* Every test starts with refilled buckets, the instance-wide one included. */
		now += 3_600_000
	})

	describe('on the pages', () => {
		it('trailing slashes on watch and playlist consume the page budget', () => {
			for (const [path, ip] of [
				['/watch', '198.51.100.7'],
				['/playlist', '198.51.100.8'],
			]) {
				expect(passesBeforeLimit(`${path}/`, { ip })).toBe(LIMITS.anonymousPages.capacity)
				expect(budget(path, { ip })?.status).toBe(429)
			}
		})

		it('answers 429 with Retry-After once one anonymous client is over its page budget', () => {
			const ip = '198.51.100.1'

			expect(passesBeforeLimit(`/watch?v=${VIDEO}`, { ip })).toBe(LIMITS.anonymousPages.capacity)

			const response = budget(`/watch?v=${VIDEO}`, { ip })

			expect(response?.status).toBe(429)
			expect(Number(response?.headers.get('Retry-After'))).toBeGreaterThan(0)
			expect(budget('/@handle', { ip })?.status).toBe(429)
			expect(budget('/channel/UCQ5Ssrs48yJBfOesfDqXUeA', { ip })?.status).toBe(429)
			expect(budget('/playlist?list=PL1', { ip })?.status).toBe(429)
			expect(budget('/partials/playlist?list=PL1&cursor=x', { ip })?.status).toBe(429)
			expect(budget('/partials/channel-search?q=x&cursor=x', { ip })?.status).toBe(429)
			expect(budget(`/watch?v=${VIDEO}`, { ip: '198.51.100.2' })).toBeNull()
		})

		it('signed-in users are not limited, however often they ask', () => {
			const caller = { ip: '198.51.100.3', user: aliceUser }

			expect(passesBeforeLimit(`/watch?v=${VIDEO}`, caller)).toBe(
				LIMITS.anonymousPages.capacity * 2,
			)
		})

		it('private mode is left to anonymousDenial', () => {
			const caller = { ip: '198.51.100.4', publicMode: false }

			expect(passesBeforeLimit(`/watch?v=${VIDEO}`, caller)).toBe(
				LIMITS.anonymousPages.capacity * 2,
			)
		})

		it('only the budgeted routes are counted', () => {
			const ip = '198.51.100.5'

			for (const path of ['/feed/history', '/_astro/app.js', '/api/search?q=x', '/api/instance']) {
				expect(passesBeforeLimit(path, { ip })).toBe(LIMITS.anonymousPages.capacity * 2)
			}
		})

		it('/_image has its own per-client budget', () => {
			const ip = '198.51.100.6'

			for (let i = 0; i < LIMITS.anonymousImages.capacity; i += 1) {
				expect(budget('/_image?href=x', { ip })).toBeNull()
			}

			expect(budget('/_image?href=x', { ip })?.status).toBe(429)
			expect(budget(`/watch?v=${VIDEO}`, { ip })).toBeNull()
		})

		it('the instance-wide bucket trips across different clients', () => {
			let first429 = -1

			for (let i = 0; i < LIMITS.anonymousPagesGlobal.capacity + 20; i += 1) {
				const response = budget(`/watch?v=${VIDEO}`, { ip: `203.0.113.${i % 250}` })

				if (response !== null && first429 === -1) {
					first429 = i
				}
			}

			expect(first429).toBe(LIMITS.anonymousPagesGlobal.capacity)
			expect(budget(`/watch?v=${VIDEO}`, { ip: '192.0.2.99' })?.status).toBe(429)
			expect(budget(`/watch?v=${VIDEO}`, { ip: '192.0.2.99', user: aliceUser })).toBeNull()
		})
	})

	describe('on /api/watch/', () => {
		it.each([
			`/api/watch/${VIDEO}`,
			`/api/watch/${VIDEO}?parts=playback`,
			`/api/watch/${VIDEO}/comments`,
			`/api/watch/${VIDEO}/transcript?lang=en`,
		])('a request for %s without a ticket spends the page budget', (path) => {
			const ip = '198.51.100.20'

			expect(passesBeforeLimit(path, { ip })).toBe(LIMITS.anonymousPages.capacity)
			expect(budget(path, { ip })?.status).toBe(429)
		})

		it('shares the budget with the /watch page, so the document is no way around it', () => {
			const ip = '198.51.100.21'

			expect(passesBeforeLimit(`/watch?v=${VIDEO}`, { ip })).toBe(LIMITS.anonymousPages.capacity)
			expect(budget(`/api/watch/${VIDEO}`, { ip })?.status).toBe(429)
		})

		it('a request with a valid ticket for the video is not counted, even over the budget', () => {
			const ip = '198.51.100.22'
			const caller = { ip, ticket: ticketFor(VIDEO, ip) }

			expect(passesBeforeLimit(`/watch?v=${VIDEO}`, { ip })).toBe(LIMITS.anonymousPages.capacity)
			expect(passesBeforeLimit(`/api/watch/${VIDEO}?parts=playback,segments`, caller)).toBe(
				LIMITS.anonymousPages.capacity * 2,
			)
		})

		it.each([
			['for another video', () => ticketFor('aaaaaaaaaaa', '198.51.100.23')],
			['minted for another client', () => ticketFor(VIDEO, '198.51.100.99')],
			['that is malformed', () => 'not-a-ticket'],
			['that is empty', () => ''],
		])('a ticket %s counts like none', (_name, ticket) => {
			const caller = { ip: '198.51.100.23', ticket: ticket() }

			expect(passesBeforeLimit(`/api/watch/${VIDEO}?parts=playback`, caller)).toBe(
				LIMITS.anonymousPages.capacity,
			)
		})

		it('an expired ticket counts like none', () => {
			const ip = '198.51.100.24'
			const ticket = ticketFor(VIDEO, ip)

			now += 24 * 3_600_000

			expect(passesBeforeLimit(`/api/watch/${VIDEO}`, { ip, ticket })).toBe(
				LIMITS.anonymousPages.capacity,
			)
		})

		it('a ticket opens nothing but the watch document: other budgeted paths still count', () => {
			const ip = '198.51.100.25'
			const caller = { ip, ticket: ticketFor(VIDEO, ip) }

			expect(passesBeforeLimit('/api/channels/UCQ5Ssrs48yJBfOesfDqXUeA', caller)).toBe(
				LIMITS.anonymousPages.capacity,
			)
		})

		it('signed-in users and private mode are never counted', () => {
			const path = `/api/watch/${VIDEO}`
			const unlimited = LIMITS.anonymousPages.capacity * 2

			expect(passesBeforeLimit(path, { ip: '198.51.100.26', user: aliceUser })).toBe(unlimited)
			expect(passesBeforeLimit(path, { ip: '198.51.100.26', publicMode: false })).toBe(unlimited)
		})
	})

	describe('on /api/channels/', () => {
		it.each([
			'/api/channels/UCQ5Ssrs48yJBfOesfDqXUeA',
			'/api/channels/UCQ5Ssrs48yJBfOesfDqXUeA/videos?sort=newest',
			'/api/channels/UCQ5Ssrs48yJBfOesfDqXUeA/search?q=x',
		])('an anonymous %s spends the page budget', (path) => {
			const ip = '198.51.100.30'

			expect(passesBeforeLimit(path, { ip })).toBe(LIMITS.anonymousPages.capacity)
			expect(budget(path, { ip })?.status).toBe(429)
			expect(budget('/channel/UCQ5Ssrs48yJBfOesfDqXUeA', { ip })?.status).toBe(429)
		})

		it('signed-in users and private mode are never counted', () => {
			const path = '/api/channels/UCQ5Ssrs48yJBfOesfDqXUeA'
			const unlimited = LIMITS.anonymousPages.capacity * 2

			expect(passesBeforeLimit(path, { ip: '198.51.100.31', user: aliceUser })).toBe(unlimited)
			expect(passesBeforeLimit(path, { ip: '198.51.100.31', publicMode: false })).toBe(unlimited)
		})
	})

	describe('on /api/playlists/', () => {
		it.each(['/api/playlists/PL1234567890', '/api/playlists/PL1234567890?cursor=abc'])(
			'an anonymous %s spends the page budget',
			(path) => {
				const ip = '198.51.100.40'

				expect(passesBeforeLimit(path, { ip })).toBe(LIMITS.anonymousPages.capacity)
				expect(budget(path, { ip })?.status).toBe(429)
				expect(budget('/playlist?list=PL1234567890', { ip })?.status).toBe(429)
			},
		)

		it('signed-in users and private mode are never counted', () => {
			const path = '/api/playlists/PL1234567890'
			const unlimited = LIMITS.anonymousPages.capacity * 2

			expect(passesBeforeLimit(path, { ip: '198.51.100.41', user: aliceUser })).toBe(unlimited)
			expect(passesBeforeLimit(path, { ip: '198.51.100.41', publicMode: false })).toBe(unlimited)
		})
	})
})
