import { describe, expect, it, spyOn } from 'bun:test'

import { startBonjour } from './bonjour'
import { fakeSocket } from './bonjour-fakes'
import { errorCode, limitedWarn } from './bonjour-log'
import type { Answer, Transport } from './bonjour-transport'

const settings = {
	name: 'Living Room',
	origin: 'https://sousvide.home.arpa',
	port: 7676,
	probeIntervalMs: 5,
	reannounceDelayMs: 20,
}

const announcing = '[bonjour] announcing "Living Room" on port 7676 for https://sousvide.home.arpa'

function ttlOf(record: Answer): number | undefined {
	return record.type === 'OPT' ? undefined : record.ttl
}

async function findAddress(): Promise<string> {
	return '192.168.1.4'
}

const query = { questions: [{ name: '_sousvide._tcp.local', type: 'PTR' }] }

function capture() {
	return {
		log: spyOn(console, 'log').mockImplementation(() => {
			/* Capture the expected log lines. */
		}),
		warn: spyOn(console, 'warn').mockImplementation(() => {
			/* Capture the expected warnings. */
		}),
	}
}

describe('Bonjour errors', () => {
	it('logs each distinct message once and stops after the limit', () => {
		const { log: info, warn } = capture()
		const log = limitedWarn(2)

		try {
			log('first')
			log('first')
			log('bad\u0000\u001B[2Jname')
			log('third')
			expect(warn.mock.calls).toEqual([['[bonjour] first'], ['[bonjour] bad  [2Jname']])
		} finally {
			info.mockRestore()
			warn.mockRestore()
		}
	})

	it('logs a transport warning without failing and keeps announcing', async () => {
		const socket = fakeSocket()
		const { log, warn } = capture()
		const responder = startBonjour(settings, () => socket, findAddress)

		try {
			socket.emit('warning', new Error('addMembership failed'))
			socket.emit('warning', new Error('addMembership failed'))
			socket.emit('ready')
			expect(await responder.ready).toBe('Living Room')
			expect(warn.mock.calls).toEqual([['[bonjour] addMembership failed']])
			expect(socket.destroy).not.toHaveBeenCalled()
			expect(log).toHaveBeenCalledWith(announcing)
		} finally {
			log.mockRestore()
			warn.mockRestore()
			await responder.stop()
		}
	}, 5000)

	it('reads the code of a system error and the message of another', () => {
		const denied = Object.assign(new Error('x'), { code: 'EPERM' })

		expect(errorCode(denied)).toBe('EPERM')
		expect(errorCode(new Error('x'))).toBe('x')
	})

	it('claims success only after a send worked and logs a failure once', async () => {
		const socket = fakeSocket([
			Object.assign(new Error('denied'), { code: 'EPERM' }),
			Object.assign(new Error('denied'), { code: 'EPERM' }),
		])

		const { log, warn } = capture()
		const responder = startBonjour(settings, () => socket, findAddress)

		try {
			socket.emit('ready')
			await responder.ready
			expect(log).not.toHaveBeenCalledWith(announcing)
			socket.emit('query', query, { address: '192.168.1.15', port: 5353 })
			expect(socket.respond).toHaveBeenCalledTimes(1)

			await new Promise((resolve) => {
				setTimeout(resolve, 60)
			})
			expect(warn.mock.calls).toEqual([['[bonjour] announcement send failed: EPERM']])
			expect(log).not.toHaveBeenCalledWith(announcing)

			socket.emit('networkInterface')
			expect(log).toHaveBeenCalledWith(announcing)
			socket.emit('query', query, { address: '192.168.1.15', port: 5353 })
			expect(socket.respond).toHaveBeenCalledTimes(4)
		} finally {
			log.mockRestore()
			warn.mockRestore()
			await responder.stop()
		}
	}, 5000)

	it('says goodbye when stopped during the first send and ignores that send afterwards', async () => {
		const socket = fakeSocket()
		const callbacks: ((error?: Error | null) => void)[] = []

		socket.respond.mockImplementation(((_packet, callback) => {
			if (callback) {
				callbacks.push(callback)
			}
		}) satisfies Transport['respond'])

		const { log, warn } = capture()
		const responder = startBonjour(settings, () => socket, findAddress)

		try {
			socket.emit('ready')
			await responder.ready
			expect(callbacks).toHaveLength(1)
			await responder.stop()
			expect(socket.respond).toHaveBeenCalledTimes(2)

			const goodbye = socket.respond.mock.calls[1]?.[0]

			expect(
				Array.isArray(goodbye)
					? goodbye.map((record) => [record.type, record.type === 'OPT' ? undefined : record.ttl])
					: [],
			).toEqual([
				['PTR', 0],
				['SRV', 0],
				['TXT', 0],
				['A', 0],
			])

			for (const callback of callbacks) {
				callback(new Error('late'))
				callback(null)
			}

			expect(log).not.toHaveBeenCalledWith(announcing)
			expect(warn).not.toHaveBeenCalled()
		} finally {
			log.mockRestore()
			warn.mockRestore()
		}
	}, 5000)

	it('gives up after 10 attempts when something keeps answering for the host name', async () => {
		const socket = fakeSocket()
		const hosts = new Set<string>()
		const { log, warn } = capture()

		socket.query.mockImplementation((packet) => {
			const host = packet.questions[1].name
			hosts.add(host)
			queueMicrotask(() => {
				socket.emit('response', {
					answers: [{ name: host, type: 'A', ttl: 120, data: '192.168.1.99' }],
					authorities: [],
					additionals: [],
				})
			})
		})

		const responder = startBonjour(settings, () => socket, findAddress)

		try {
			socket.emit('ready')

			expect(await Promise.allSettled([responder.ready])).toEqual([
				{ status: 'rejected', reason: new Error('name is still in use after 10 attempts') },
			])
			expect(socket.query).toHaveBeenCalledTimes(10)
			expect(hosts.size).toBeGreaterThan(1)
			expect(socket.respond).not.toHaveBeenCalled()
			expect(warn.mock.calls).toEqual([
				['[bonjour] not announcing: name is still in use after 10 attempts'],
			])
			await responder.stop()
			await responder.stop()
			expect(socket.destroy).toHaveBeenCalledTimes(1)
		} finally {
			log.mockRestore()
			warn.mockRestore()
		}
	}, 10_000)

	it('withdraws the records once when the socket fails after probing, and stop is then harmless', async () => {
		const socket = fakeSocket()
		const { log, warn } = capture()
		const responder = startBonjour(settings, () => socket, findAddress)
		const failure = Object.assign(new Error('boom'), { code: 'ECONNRESET' })

		try {
			socket.emit('ready')
			await responder.ready
			socket.respond.mockClear()
			socket.emit('error', failure)
			await responder.stop()
			await responder.stop()

			const goodbye = socket.respond.mock.calls[0]?.[0]

			expect(socket.respond).toHaveBeenCalledTimes(1)
			expect(
				Array.isArray(goodbye) ? goodbye.map((record) => [record.type, ttlOf(record)]) : [],
			).toEqual([
				['PTR', 0],
				['SRV', 0],
				['TXT', 0],
				['A', 0],
			])
			expect(socket.destroy).toHaveBeenCalledTimes(1)
			expect(warn.mock.calls).toEqual([['[bonjour] not announcing: ECONNRESET']])
		} finally {
			log.mockRestore()
			warn.mockRestore()
		}
	}, 5000)

	it('sends nothing when the socket fails before probing finished', async () => {
		const socket = fakeSocket()
		const { log, warn } = capture()
		const responder = startBonjour(settings, () => socket, findAddress)

		try {
			socket.emit('ready')
			socket.emit('error', Object.assign(new Error('boom'), { code: 'EACCES' }))
			await responder.stop()

			expect(await Promise.allSettled([responder.ready])).toHaveLength(1)
			expect(socket.respond).not.toHaveBeenCalled()
			expect(socket.destroy).toHaveBeenCalledTimes(1)
		} finally {
			log.mockRestore()
			warn.mockRestore()
		}
	}, 5000)
})
