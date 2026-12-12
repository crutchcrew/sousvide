import { CryptoHasher } from 'bun'
import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test'

import { createTickets, TICKET_MAX_LIFETIME_SECONDS, TICKET_TTL_SECONDS } from './tickets'

const SECRET = 'a'.repeat(32)

const OTHER_SECRET = 'b'.repeat(32)

const VIDEO = 'DLOQOUWmRpI'

const OTHER_VIDEO = 'aaaaaaaaaaa'

const CLIENT = '203.0.113.7'

const START = Date.UTC(2026, 5, 1)

describe('stream tickets', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		setSystemTime(START)
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	describe('tickets', () => {
		it('signs a ticket that verifies for its video and client', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(true)
		})

		it('verifies without a video id (the proxy) but still checks the client', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			expect(tickets.verifyTicket(ticket, null, CLIENT)).toBe(true)
			expect(tickets.verifyTicket(ticket, null, '198.51.100.1')).toBe(false)
		})

		it('rejects another video id and another client', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			expect(tickets.verifyTicket(ticket, OTHER_VIDEO, CLIENT)).toBe(false)
			expect(tickets.verifyTicket(ticket, VIDEO, '198.51.100.1')).toBe(false)
		})

		it('expires after 15 minutes', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime((TICKET_TTL_SECONDS - 1) * 1000)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(true)
			vi.advanceTimersByTime(1000)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(false)
		})

		it('rejects tampered tickets', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })

			const [iat = '', exp = '', video = '', signature = ''] = tickets
				.signTicket(VIDEO, CLIENT)
				.split('.')

			const later = String(Number(exp) + 3600)
			expect(tickets.verifyTicket(`${iat}.${later}.${video}.${signature}`, VIDEO, CLIENT)).toBe(
				false,
			)
			expect(tickets.verifyTicket(`${iat}.${exp}.${OTHER_VIDEO}.${signature}`, null, CLIENT)).toBe(
				false,
			)
			expect(tickets.verifyTicket(`${iat}.${exp}.${video}.${signature}x`, VIDEO, CLIENT)).toBe(
				false,
			)

			const flipped = signature.startsWith('A')
				? `B${signature.slice(1)}`
				: `A${signature.slice(1)}`

			expect(tickets.verifyTicket(`${iat}.${exp}.${video}.${flipped}`, VIDEO, CLIENT)).toBe(false)
		})

		it('rejects malformed input', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })

			for (const bad of [null, '', 'garbage', 'a.b.c', '1.2.3.4', '1.2.DLOQOUWmRpI.short']) {
				expect(tickets.verifyTicket(bad, null, CLIENT)).toBe(false)
			}
		})

		it('verifies with every secret but signs with the first', async () => {
			const old = await createTickets({ secrets: [SECRET] })
			const rotated = await createTickets({ secrets: [OTHER_SECRET, SECRET] })
			const oldTicket = old.signTicket(VIDEO, CLIENT)
			expect(rotated.verifyTicket(oldTicket, VIDEO, CLIENT)).toBe(true)
			const newTicket = rotated.signTicket(VIDEO, CLIENT)
			expect(old.verifyTicket(newTicket, VIDEO, CLIENT)).toBe(false)
			const dropped = await createTickets({ secrets: [OTHER_SECRET] })
			expect(dropped.verifyTicket(oldTicket, VIDEO, CLIENT)).toBe(false)
		})

		it('does not sign with the raw secret (HKDF key separation)', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const iat = Math.floor(START / 1000)
			const exp = iat + TICKET_TTL_SECONDS

			const signature = new CryptoHasher('sha256', SECRET)
				.update(`v1|${VIDEO}|${iat}|${exp}|${CLIENT}`)
				.digest('base64url')

			expect(tickets.verifyTicket(`${iat}.${exp}.${VIDEO}.${signature}`, VIDEO, CLIENT)).toBe(false)
		})

		it('requires at least one secret', async () => {
			let failure: Error | null = null

			try {
				await createTickets({ secrets: [] })
			} catch (error) {
				if (error instanceof Error) {
					failure = error
				}
			}

			expect(failure).toBeInstanceOf(Error)
		})
	})

	describe('renewal', () => {
		it('issues a fresh ticket for a valid one, keeping the issue time', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime(600 * 1000)
			const renewed = tickets.renewTicket(ticket, VIDEO, CLIENT)
			expect(renewed).not.toBeNull()
			expect(renewed?.split('.')[0]).toBe(ticket.split('.')[0])
			vi.advanceTimersByTime((TICKET_TTL_SECONDS - 600) * 1000)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(false)
			expect(tickets.verifyTicket(renewed, VIDEO, CLIENT)).toBe(true)
		})

		it('refuses another video, another client and a missing ticket', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			expect(tickets.renewTicket(ticket, OTHER_VIDEO, CLIENT)).toBeNull()
			expect(tickets.renewTicket(ticket, VIDEO, '198.51.100.1')).toBeNull()
			expect(tickets.renewTicket(null, VIDEO, CLIENT)).toBeNull()
		})

		it('renews a ticket that expired while the page slept, keeping the issue time', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime(40 * 60_000)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(false)

			const renewed = tickets.renewTicket(ticket, VIDEO, CLIENT)
			const [iat, exp] = renewed?.split('.') ?? []
			expect(iat).toBe(ticket.split('.')[0])
			expect(Number(exp)).toBe(Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS)
			expect(tickets.verifyTicket(renewed, VIDEO, CLIENT)).toBe(true)
		})

		it('still refuses an expired ticket for another video or client', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime(TICKET_TTL_SECONDS * 1000)
			expect(tickets.renewTicket(ticket, OTHER_VIDEO, CLIENT)).toBeNull()
			expect(tickets.renewTicket(ticket, VIDEO, '198.51.100.1')).toBeNull()
		})

		it('refuses renewal from 6 hours after the first issue, expired or not', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			const ticket = tickets.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime((TICKET_MAX_LIFETIME_SECONDS - 1) * 1000)

			const renewed = tickets.renewTicket(ticket, VIDEO, CLIENT)
			expect(Number(renewed?.split('.')[1])).toBe(START / 1000 + TICKET_MAX_LIFETIME_SECONDS)
			expect(tickets.verifyTicket(renewed, VIDEO, CLIENT)).toBe(true)

			vi.advanceTimersByTime(1000)
			expect(tickets.renewTicket(ticket, VIDEO, CLIENT)).toBeNull()
			expect(tickets.renewTicket(renewed, VIDEO, CLIENT)).toBeNull()
		})

		it('renews an expired ticket signed with an older secret and re-signs it with the first', async () => {
			const old = await createTickets({ secrets: [SECRET] })
			const rotated = await createTickets({ secrets: [OTHER_SECRET, SECRET] })
			const current = await createTickets({ secrets: [OTHER_SECRET] })
			const ticket = old.signTicket(VIDEO, CLIENT)
			vi.advanceTimersByTime(TICKET_TTL_SECONDS * 1000)

			const renewed = rotated.renewTicket(ticket, VIDEO, CLIENT)
			expect(current.verifyTicket(renewed, VIDEO, CLIENT)).toBe(true)
			expect(old.verifyTicket(renewed, VIDEO, CLIENT)).toBe(false)
			expect(current.renewTicket(ticket, VIDEO, CLIENT)).toBeNull()
		})

		it('stops chaining 6 hours after the first issue', async () => {
			const tickets = await createTickets({ secrets: [SECRET] })
			let ticket = tickets.signTicket(VIDEO, CLIENT)
			let renewals = 0

			for (;;) {
				vi.advanceTimersByTime((TICKET_TTL_SECONDS - 60) * 1000)
				const next = tickets.renewTicket(ticket, VIDEO, CLIENT)

				if (next === null) {
					break
				}

				ticket = next
				renewals += 1
				expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(true)
			}

			expect(renewals).toBeGreaterThan(20)
			expect(Date.now() - START).toBeLessThanOrEqual((TICKET_MAX_LIFETIME_SECONDS + 900) * 1000)
			vi.advanceTimersByTime(TICKET_MAX_LIFETIME_SECONDS * 1000)
			expect(tickets.verifyTicket(ticket, VIDEO, CLIENT)).toBe(false)
		})
	})
})
