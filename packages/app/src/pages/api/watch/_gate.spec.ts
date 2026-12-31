import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { WatchDocument } from '#/features/player/api'
import { playerSpecFromDocument } from '#/features/player/player-spec'
import * as resolve from '#/features/player/server/resolve'
import { spyOnWatchLookups } from '#/features/player/server/watch-document-test-harness'
import { TICKET_MAX_LIFETIME_SECONDS, TICKET_TTL_SECONDS } from '#/server/auth/tickets'
import { tickets } from '#/server/auth/token-service'
import { LIMITS } from '#/server/limits'
import { userFactory } from '#tests/factories/user'

import { GET } from './[id]'
import { freshCall, mode, send, type Call } from './_spec-helpers'

describe('GET /api/watch/:id gate', () => {
	let call = freshCall()

	// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as is.
	function get(overrides: Partial<Call> = {}) {
		return send(GET, { ...call, ...overrides })
	}

	beforeEach(() => {
		call = freshCall()
		spyOnWatchLookups(call.videoId)
		mode('public')
	})

	afterEach(() => {
		mock.restore()
	})

	describe('the gate, for an anonymous caller on a public instance', () => {
		it('mints a ticket with the whole document and serves playback with it', async () => {
			const { body } = await get()

			expect(body).toMatchObject({ playback: { mode: 'direct' }, errors: {} })
			expect(tickets.verifyTicket(`${body.ticket}`, call.videoId, call.address)).toBe(true)
		})

		it('answers a document the player spec takes its ticket from', async () => {
			const { body } = await get()

			// SAFETY: a request without `parts` answers the whole document.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
			const { ticket } = playerSpecFromDocument(body as WatchDocument)

			expect(tickets.verifyTicket(ticket, call.videoId, call.address)).toBe(true)
			expect(tickets.verifyTicket(ticket, 'aaaaaaaaaaa', call.address)).toBe(false)
		})

		it('refuses playback alone without a ticket', async () => {
			const { response, body } = await get({ query: '?parts=playback' })

			expect({ status: response.status, body }).toMatchObject({
				status: 200,
				body: { playback: null, errors: { playback: { code: 'TICKET_REQUIRED' } } },
			})

			expect(resolve.resolvePlayback).not.toHaveBeenCalled()
		})

		it.each([
			['another video', (other: Call) => tickets.signTicket('aaaaaaaaaaa', other.address)],
			['another network', (other: Call) => tickets.signTicket(other.videoId, '10.200.0.1')],
			['no signature', () => 'forged'],
		])('refuses playback alone with a ticket for %s', async (_name, ticketFor) => {
			const { body } = await get({ query: '?parts=playback', ticket: ticketFor(call) })

			expect(body).toMatchObject({
				playback: null,
				errors: { playback: { code: 'TICKET_REQUIRED' } },
			})
		})

		it('renews an expired ticket but serves no playback with it', async () => {
			const ticket = tickets.signTicket(call.videoId, call.address)
			spyOn(Date, 'now').mockReturnValue(Date.now() + (TICKET_TTL_SECONDS + 60) * 1000)
			const { body } = await get({ query: '?parts=playback,ticket', ticket })

			expect(tickets.verifyTicket(`${body.ticket}`, call.videoId, call.address)).toBe(true)
			expect(body).toMatchObject({
				playback: null,
				errors: { playback: { code: 'TICKET_REQUIRED' } },
			})
			expect(body.errors).not.toHaveProperty('ticket')
		})

		it('refuses renewal 6 hours after the first issue', async () => {
			const ticket = tickets.signTicket(call.videoId, call.address)
			spyOn(Date, 'now').mockReturnValue(Date.now() + TICKET_MAX_LIFETIME_SECONDS * 1000)
			const { body } = await get({ query: '?parts=ticket', ticket })

			expect(body).toMatchObject({ ticket: null, errors: { ticket: { code: 'TICKET_REQUIRED' } } })
		})

		it('serves playback alone with the ticket of this video and network', async () => {
			const ticket = tickets.signTicket(call.videoId, call.address)
			const { body } = await get({ query: '?parts=playback', ticket })

			expect(body).toMatchObject({ playback: { mode: 'direct' }, errors: {} })
		})

		it('never mints a ticket for a request that names parts', async () => {
			const { body } = await get({ query: '?parts=ticket' })
			const mixed = await get({ query: '?parts=video,playback,ticket' })

			expect([body, mixed.body]).toMatchObject([
				{ ticket: null, errors: { ticket: { code: 'TICKET_REQUIRED' } } },
				{
					ticket: null,
					playback: null,
					errors: { ticket: { code: 'TICKET_REQUIRED' }, playback: { code: 'TICKET_REQUIRED' } },
				},
			])
		})

		it('renews a still-valid ticket', async () => {
			const ticket = tickets.signTicket(call.videoId, call.address)
			const { body } = await get({ query: '?parts=ticket', ticket })

			expect(tickets.verifyTicket(`${body.ticket}`, call.videoId, call.address)).toBe(true)
			expect(body.errors).toEqual({})
		})

		it('serves segments and counts without a ticket, as their routes did', async () => {
			const { body } = await get({ query: '?parts=segments,counts' })

			expect(body).toMatchObject({ segments: [{ id: 'a' }], counts: { views: 1234 }, errors: {} })
		})

		it('stops minting once the player limit is spent', async () => {
			for (let request = 0; request < LIMITS.player.capacity; request += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One request after another spends the bucket.
				await get()
			}

			const { response, body } = await get()

			expect({ status: response.status, retryAfter: response.headers.has('Retry-After') }).toEqual({
				status: 200,
				retryAfter: true,
			})

			expect(body).toMatchObject({
				video: { title: 'Transformers' },
				ticket: null,
				playback: null,
				segments: null,
				counts: null,
				errors: {
					playback: { code: 'RATE_LIMITED' },
					ticket: { code: 'RATE_LIMITED' },
					segments: { code: 'RATE_LIMITED' },
					counts: { code: 'RATE_LIMITED' },
				},
			})
		})
	})

	describe('the player limit', () => {
		it('takes one token for a request that names several gated parts', async () => {
			const user = userFactory.build()
			const query = '?parts=playback,segments,counts,ticket'
			let last = await get({ user, query })

			for (let request = 1; request < LIMITS.player.capacity; request += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One request after another spends the bucket.
				last = await get({ user, query })
			}

			const over = await get({ user, query })

			expect([last.body.errors, over.body.errors]).toMatchObject([
				{},
				{ playback: { code: 'RATE_LIMITED' }, segments: { code: 'RATE_LIMITED' } },
			])

			expect(last.body.errors).toEqual({})
		})

		it('counts a signed-in caller too, and leaves the ungated parts alone', async () => {
			const user = userFactory.build()

			for (let request = 0; request < LIMITS.player.capacity + 1; request += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One request after another spends the bucket.
				await get({ user, query: '?parts=playback' })
			}

			const refused = await get({ user, query: '?parts=playback' })
			const open = await get({ user, query: '?parts=video,viewer,preferences' })

			expect(refused.body).toMatchObject({
				playback: null,
				errors: { playback: { code: 'RATE_LIMITED' } },
			})
			expect(open.body).toMatchObject({ video: { title: 'Transformers' }, errors: {} })
			expect(open.response.headers.has('Retry-After')).toBe(false)
		})
	})

	describe('for a signed-in caller', () => {
		it('needs no ticket for playback and gets none', async () => {
			const user = userFactory.build()
			const { body } = await get({ user, query: '?parts=playback,ticket' })

			expect(body).toMatchObject({ playback: { mode: 'direct' }, ticket: null, errors: {} })
		})

		it('gets no ticket in private mode either', async () => {
			mode('private')

			const { body } = await get({ user: userFactory.build() })

			expect(body).toMatchObject({ playback: { mode: 'direct' }, ticket: null, errors: {} })
		})
	})
})
