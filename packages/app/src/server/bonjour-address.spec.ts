import { describe, expect, it, spyOn } from 'bun:test'

import { bonjourAddresses, startBonjour } from './bonjour'
import { fakeSocket } from './bonjour-fakes'
import { bonjourRecords, isAnnouncablePort, replyToQuestions } from './bonjour-records'

const service = '_sousvide._tcp.local'

const host = 'sousvide-deadbeef.local'

const settings = { name: 'Living Room', origin: 'https://sousvide.home.arpa', port: 7676 }

const { name } = settings

const responderSettings = { ...settings, probeIntervalMs: 5 }

describe('Bonjour address record', () => {
	it('answers an address query with the single outgoing address only', () => {
		const address = { type: 'A' as const, name: host, ttl: 120, flush: true, data: '192.168.1.4' }
		const records = bonjourRecords({ ...settings, label: name, host })

		expect(bonjourAddresses(host, '192.168.1.4')).toEqual([address])
		expect(bonjourAddresses(host)).toEqual([])
		expect(
			replyToQuestions(
				[{ name: host, type: 'A' }],
				{ records, address: '192.168.1.4' },
				new Map<string, number>(),
			),
		).toEqual({ answers: [address], additionals: [] })
		expect(
			replyToQuestions(
				[
					{ name: service, type: 'PTR' },
					{ name: host, type: 'A' },
				],
				{ records, address: '192.168.1.4' },
				new Map<string, number>(),
			).additionals,
		).toEqual([records[1], records[2]])
	})

	it('answers without an A record when no outgoing address can be determined', () => {
		const records = bonjourRecords({ ...settings, label: name, host })

		expect(
			replyToQuestions(
				[{ name: host, type: 'A' }],
				{ records, address: undefined },
				new Map<string, number>(),
			),
		).toEqual({ answers: [], additionals: [] })
		expect(
			replyToQuestions(
				[{ name: service, type: 'PTR' }],
				{ records, address: undefined },
				new Map<string, number>(),
			).additionals?.map((record) => record.type),
		).toEqual(['SRV', 'TXT'])
	})

	it.each([
		['spoofed docker0 source', '172.17.0.99', '192.168.1.4'],
		['spoofed VPN source', '10.2.0.77', '192.168.1.4'],
		['undeterminable address', '192.168.1.15', undefined],
	])(
		'%s never adds another address to the reply',
		async (_case, source, outgoing) => {
			const socket = fakeSocket()

			const responder = startBonjour(
				responderSettings,
				() => socket,
				async () => outgoing,
			)

			const warn = spyOn(console, 'warn').mockImplementation(() => {
				/* Capture the expected missing-address warning. */
			})

			try {
				socket.emit('ready')
				await responder.ready
				socket.respond.mockClear()

				socket.emit(
					'query',
					{ questions: [{ name: service, type: 'PTR' }] },
					{ address: source, port: 5353 },
				)
				expect(socket.respond).toHaveBeenCalledTimes(1)

				const reply = socket.respond.mock.calls[0]?.[0]

				const additionals = Array.isArray(reply) ? [] : (reply.additionals ?? [])

				expect(additionals.flatMap((record) => (record.type === 'A' ? [record.data] : []))).toEqual(
					outgoing === undefined ? [] : [outgoing],
				)
				expect(warn).toHaveBeenCalledTimes(outgoing === undefined ? 1 : 0)
			} finally {
				warn.mockRestore()
				await responder.stop()
			}
		},
		5000,
	)

	describe('Bonjour port', () => {
		it.each([
			[7676, true],
			[1, true],
			[65_535, true],
			[0, false],
			[65_536, false],
			[1.5, false],
			[Number.NaN, false],
		])('announces port %p: %p', (port, expected) => {
			expect(isAnnouncablePort(port)).toBe(expected)
		})
	})
})
