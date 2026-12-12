import { beforeEach, describe, expect, it } from 'bun:test'

import { cleanDeviceName } from './device-name'
import {
	createPairingStore,
	PAIRING_INTERVAL_SECONDS,
	PAIRING_TTL_MS,
	type PairingStore,
} from './pairings'

const livingRoomTv = {
	client: 'tvos',
	deviceName: 'Living room Apple TV',
	appVersion: '1.0',
} as const

describe('pairings', () => {
	describe('cleanDeviceName', () => {
		it.each([
			['Living room Apple TV', 'Living room Apple TV'],
			['Paul’s TV (4K) – 2!', 'Paul’s TV (4K) – 2!'],
			['Телевизор 寝室のテレビ تلفاز', 'Телевизор 寝室のテレビ تلفاز'],
			['  Living\r\n\troom\u00A0\u2028TV  ', 'Living room TV'],
			[
				'this device\u202E to continue\u200B watching\u0000\u2066',
				'this device to continue watching',
			],
			['\uFEFF\u200D \n', null],
		])('reads %j as %j', (name, cleaned) => {
			expect(cleanDeviceName(name)).toBe(cleaned)
		})
	})

	describe('createPairingStore', () => {
		let time = 0
		let store: PairingStore = createPairingStore()

		beforeEach(() => {
			time = Date.UTC(2026, 10, 11, 12)
			store = createPairingStore({ now: () => time })
		})

		describe('start', () => {
			it('issues a displayed code of consonants, a 256-bit device code and a ten-minute expiry', () => {
				const started = store.start(livingRoomTv)

				expect(started).toMatchObject({
					expiresAt: new Date(time + PAIRING_TTL_MS),
					interval: PAIRING_INTERVAL_SECONDS,
				})
				expect(started?.userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/u)
				expect(started?.deviceCode).toMatch(/^[\w-]{43}$/u)
			})

			it('gives every TV its own codes', () => {
				const codes = Array.from({ length: 50 }, () => store.start(livingRoomTv))

				expect(new Set(codes.map((started) => started?.userCode)).size).toBe(50)
				expect(new Set(codes.map((started) => started?.deviceCode)).size).toBe(50)
			})

			it('refuses a new pairing while the store is full of live ones', () => {
				const small = createPairingStore({ now: () => time, maxEntries: 2 })
				small.start(livingRoomTv)
				small.start(livingRoomTv)

				expect(small.start(livingRoomTv)).toBeNull()
			})

			it('makes room by dropping expired pairings', () => {
				const small = createPairingStore({ now: () => time, maxEntries: 1 })
				const first = small.start(livingRoomTv)
				time += PAIRING_TTL_MS

				expect(small.start(livingRoomTv)).not.toBeNull()
				expect(first && small.poll(first.deviceCode)).toEqual({ status: 'expired' })
			})
		})

		describe('open', () => {
			it('finds the pairing by its code in any case and marks it opened', () => {
				const started = store.start(livingRoomTv)

				expect(store.open(started?.userCode.toLowerCase() ?? '')).toEqual({
					...livingRoomTv,
					userCode: started?.userCode ?? '',
					status: 'opened',
					createdAt: new Date(time),
					expiresAt: new Date(time + PAIRING_TTL_MS),
				})
				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'opened' })
			})

			it('finds nothing for an unknown, malformed or expired code', () => {
				const started = store.start(livingRoomTv)
				time += PAIRING_TTL_MS

				expect(store.open('BCDF-GHJK')).toBeNull()
				expect(store.open('not a code')).toBeNull()
				expect(store.open(started?.userCode ?? '')).toBeNull()
			})

			it('keeps a decided pairing’s status', () => {
				const started = store.start(livingRoomTv)
				store.decide(started?.userCode ?? '', 'alice', 'approve')

				expect(store.open(started?.userCode ?? '')?.status).toBe('approved')
			})
		})

		describe('decide', () => {
			it('answers not-found for an unknown or expired code', () => {
				const started = store.start(livingRoomTv)
				time += PAIRING_TTL_MS

				expect(store.decide('BCDF-GHJK', 'alice', 'approve')).toBe('not-found')
				expect(store.decide(started?.userCode ?? '', 'alice', 'approve')).toBe('not-found')
			})

			it('accepts the same decision twice from the same user and refuses any other', () => {
				const started = store.start(livingRoomTv)
				const code = started?.userCode ?? ''

				expect(store.decide(code, 'alice', 'approve')).toBe('decided')
				expect(store.decide(code, 'alice', 'approve')).toBe('decided')
				expect(store.decide(code, 'alice', 'deny')).toBe('already-decided')
				expect(store.decide(code, 'bob', 'approve')).toBe('already-decided')
			})
		})

		describe('dropApprovedBy', () => {
			it('drops the pairings that user approved, and no denied, undecided or other user’s one', () => {
				const [approved, denied, bobs, undecided] = Array.from({ length: 4 }, () =>
					store.start(livingRoomTv),
				)

				store.decide(approved?.userCode ?? '', 'alice', 'approve')
				store.decide(denied?.userCode ?? '', 'alice', 'deny')
				store.decide(bobs?.userCode ?? '', 'bob', 'approve')
				store.dropApprovedBy('alice')

				expect(
					[approved, denied, bobs, undecided].map(
						(started) => store.poll(started?.deviceCode ?? '').status,
					),
				).toEqual(['expired', 'denied', 'approved', 'pending'])
				expect(store.open(approved?.userCode ?? '')).toBeNull()
			})

			it('keeps an approval made after the revocation it is given', () => {
				const [before, after] = Array.from({ length: 2 }, () => store.start(livingRoomTv))

				store.decide(before?.userCode ?? '', 'alice', 'approve')
				const revokedAt = time
				time += 1
				store.decide(after?.userCode ?? '', 'alice', 'approve')
				store.dropApprovedBy('alice', revokedAt)

				expect(
					[before, after].map((started) => store.poll(started?.deviceCode ?? '').status),
				).toEqual(['expired', 'approved'])
			})
		})

		describe('poll', () => {
			it('answers pending until someone opens the code', () => {
				const started = store.start(livingRoomTv)

				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'pending' })
			})

			it('hands an approval over once, with the user and the TV', () => {
				const started = store.start(livingRoomTv)
				store.decide(started?.userCode ?? '', 'alice', 'approve')

				expect(store.poll(started?.deviceCode ?? '')).toEqual({
					status: 'approved',
					userId: 'alice',
					device: livingRoomTv,
				})
				time += PAIRING_INTERVAL_SECONDS * 1000
				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'expired' })
				expect(store.open(started?.userCode ?? '')).toBeNull()
			})

			it('reports a denial once', () => {
				const started = store.start(livingRoomTv)
				store.decide(started?.userCode ?? '', 'alice', 'deny')

				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'denied' })
				time += PAIRING_INTERVAL_SECONDS * 1000
				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'expired' })
			})

			it('answers expired for an unknown device code and after ten minutes', () => {
				const started = store.start(livingRoomTv)

				expect(store.poll('unknown')).toEqual({ status: 'expired' })
				time += PAIRING_TTL_MS
				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'expired' })
			})

			it('slows down a TV that polls sooner than the interval', () => {
				const started = store.start(livingRoomTv)
				store.poll(started?.deviceCode ?? '')
				time += 1000

				expect(store.poll(started?.deviceCode ?? '')).toEqual({
					status: 'slow-down',
					retryAfter: PAIRING_INTERVAL_SECONDS - 1,
				})
			})

			it('counts the interval from the last poll it answered, with a second of leeway', () => {
				const started = store.start(livingRoomTv)
				store.poll(started?.deviceCode ?? '')
				time += 2000
				store.poll(started?.deviceCode ?? '')
				time += (PAIRING_INTERVAL_SECONDS - 2 - 1) * 1000

				expect(store.poll(started?.deviceCode ?? '')).toEqual({ status: 'pending' })
			})
		})
	})
})
