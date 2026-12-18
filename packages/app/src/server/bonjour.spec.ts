import { describe, expect, it, mock, spyOn } from 'bun:test'
import { Buffer } from 'node:buffer'
import { randomInt } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { NetworkInterfaceInfoIPv4 } from 'node:os'

import multicastDns from 'multicast-dns'

import { bonjourAddresses, bonjourLabel, bonjourRecords, startBonjour } from './bonjour'

const service = '_sousvide._tcp.local'

const name = 'Living Room'

const origin = 'https://sousvide.home.arpa'

const host = 'sousvide-deadbeef.local'

const port = 7676

const instance = `${name}.${service}`

const settings = { name, origin, port }

function fakeSocket() {
	// oxlint-disable-next-line unicorn/prefer-event-target -- The multicast-dns transport uses Node's EventEmitter API.
	return Object.assign(new EventEmitter(), {
		query: mock(),
		respond: mock(),
		destroy: mock((done?: () => void) => {
			done?.()
		}),
	})
}

function ipv4(address: string, netmask: string, internal = false): NetworkInterfaceInfoIPv4 {
	return { address, family: 'IPv4', netmask, internal, mac: '00:00:00:00:00:00', cidr: null }
}

async function receive(
	browser: multicastDns.MulticastDNS,
	accept: (packet: multicastDns.ResponsePacket) => boolean,
	{ send, timeoutMs = 2000 }: { send: () => void; timeoutMs?: number },
): Promise<multicastDns.ResponsePacket> {
	const packet = Promise.withResolvers<multicastDns.ResponsePacket>()

	const timer = setTimeout(() => {
		packet.reject(new Error('no matching mDNS response'))
	}, timeoutMs)

	function listener(response: multicastDns.ResponsePacket) {
		if (accept(response)) {
			packet.resolve(response)
		}
	}

	browser.on('response', listener)

	try {
		send()

		return await packet.promise
	} finally {
		clearTimeout(timer)
		browser.off('response', listener)
	}
}

async function resolveService(browser: multicastDns.MulticastDNS): Promise<string> {
	const ptr = await receive(
		browser,
		(packet) => packet.answers.length === 1 && packet.answers[0]?.type === 'PTR',
		{
			send() {
				browser.query(service, 'PTR')
			},
		},
	)

	expect(ptr.answers).toEqual([
		{ name: service, type: 'PTR', ttl: 4500, class: 'IN', flush: false, data: instance },
	])
	expect(ptr.additionals.map((record) => record.type)).toEqual(['SRV', 'TXT'])

	const details = await receive(browser, (packet) => packet.answers.length === 2, {
		send() {
			browser.query([
				{ name: instance, type: 'SRV' },
				{ name: instance, type: 'TXT' },
			])
		},
	})

	const [srv, txt] = details.answers

	if (srv.type !== 'SRV' || txt.type !== 'TXT' || !Array.isArray(txt.data)) {
		throw new Error('missing SRV or TXT')
	}

	expect(txt.data.map((entry) => entry.toString())).toEqual([`origin=${origin}`, `name=${name}`])
	expect(srv.data.port).toBe(port)
	expect(srv.data.target).toMatch(/^sousvide-[0-9a-f]{8}\.local$/u)

	return srv.data.target
}

describe('Bonjour', () => {
	it('announces exactly PTR, SRV and TXT and expires all three in a goodbye', () => {
		const options = { ...settings, label: name, host }

		expect(bonjourRecords(options)).toEqual([
			{ type: 'PTR', name: service, ttl: 4500, data: instance },
			{ type: 'SRV', name: instance, ttl: 120, flush: true, data: { target: host, port } },
			{
				type: 'TXT',
				name: instance,
				ttl: 4500,
				flush: true,
				data: [`origin=${origin}`, `name=${name}`],
			},
		])
		expect(bonjourRecords(options, 0).map((record) => record.ttl)).toEqual([0, 0, 0])
	})

	it('returns only deduplicated addresses on the querier subnet', () => {
		const lan = ipv4('192.168.1.4', '255.255.255.0')

		const interfaces = {
			eth0: [lan, lan],
			docker0: [ipv4('172.17.0.1', '255.255.0.0')],
			vpn: [ipv4('10.2.0.2', '255.255.255.0')],
			lo: [ipv4('127.0.0.1', '255.0.0.0', true)],
		}

		expect(bonjourAddresses(host, '192.168.1.15', interfaces)).toEqual([
			{ type: 'A', name: host, ttl: 120, flush: true, data: lan.address },
		])
		expect(bonjourAddresses(host, '192.168.2.15', interfaces)).toEqual([])
		expect(bonjourAddresses(host, '127.0.0.1', interfaces)).toEqual([])
	})

	it('suffixes the DNS label on a UTF-8 boundary without changing TXT name', () => {
		expect(bonjourLabel(name, 2)).toBe('Living Room (2)')
		expect(bonjourLabel(name, 3)).toBe('Living Room (3)')
		const longName = '界'.repeat(21)
		const label = bonjourLabel(longName, 2)

		expect(label).toBe(`${'界'.repeat(19)} (2)`)
		expect(Buffer.byteLength(label)).toBeLessThanOrEqual(63)
		expect(bonjourRecords({ ...settings, name: longName, label, host })[2].data[1]).toBe(
			`name=${longName}`,
		)
	})

	it('logs an unavailable socket once, settles ready and allows repeated stops', async () => {
		const socket = fakeSocket()

		const warn = spyOn(console, 'warn').mockImplementation(() => {
			/* Capture the expected transport warning. */
		})

		const responder = startBonjour(settings, () => socket)

		const failure = Object.assign(new Error('bind failed'), { code: 'EADDRINUSE' })

		try {
			socket.emit('error', failure)
			socket.emit('error', failure)
			await responder.stop()
			await responder.stop()

			expect(await Promise.allSettled([responder.ready])).toEqual([
				{ status: 'rejected', reason: failure },
			])
			expect(warn).toHaveBeenCalledTimes(1)
			expect(warn).toHaveBeenCalledWith('[bonjour] not announcing: EADDRINUSE')
			expect(socket.destroy).toHaveBeenCalledTimes(1)
			expect(socket.respond).not.toHaveBeenCalled()
		} finally {
			warn.mockRestore()
		}
	})

	it('cancels a scheduled probe and sends no packets when stopped before probing', async () => {
		const socket = fakeSocket()
		const responder = startBonjour(settings, () => socket)
		socket.emit('ready')
		await Promise.all([responder.stop(), responder.stop()])
		expect(await Promise.allSettled([responder.ready])).toEqual([
			{ status: 'rejected', reason: new Error('Bonjour stopped before announcing') },
		])
		expect(socket.query).not.toHaveBeenCalled()
		expect(socket.respond).not.toHaveBeenCalled()
		expect(socket.destroy).toHaveBeenCalledTimes(1)
	})

	it('discovers, renames and says goodbye on isolated IPv4 loopback', async () => {
		const mdns = { port: randomInt(40_000, 60_001), ip: '239.255.70.77', interface: '127.0.0.1' }
		const browser = multicastDns({ ...mdns, bind: '0.0.0.0', ttl: 1 })
		const bound = Promise.withResolvers<true>()
		browser.on('ready', () => {
			bound.resolve(true)
		})
		browser.on('error', bound.reject)
		const first = startBonjour({ ...settings, mdns })
		let second: ReturnType<typeof startBonjour> | undefined

		try {
			await bound.promise
			expect(await first.ready).toBe(name)
			const target = await resolveService(browser)

			const addressReply = receive(
				browser,
				(packet) => packet.answers.some((record) => record.type === 'A'),
				{
					send() {
						browser.query(target, 'A')
					},
					timeoutMs: 300,
				},
			)

			expect(await Promise.allSettled([addressReply])).toEqual([
				{ status: 'rejected', reason: new Error('no matching mDNS response') },
			])

			second = startBonjour({ ...settings, mdns, port: port + 1 })
			expect(await second.ready).toBe(`${name} (2)`)

			const goodbye = await receive(
				browser,
				(packet) =>
					packet.answers.some(
						(record) => record.type !== 'OPT' && record.name === instance && record.ttl === 0,
					),
				{
					send() {
						first.stop().catch(() => null)
					},
				},
			)

			expect(
				goodbye.answers.map((record) => [
					record.type,
					record.type === 'OPT' ? undefined : record.ttl,
				]),
			).toEqual([
				['PTR', 0],
				['SRV', 0],
				['TXT', 0],
			])
		} finally {
			await Promise.all([
				first.stop(),
				second?.stop(),
				new Promise<void>((resolve) => {
					browser.destroy(resolve)
				}),
			])
		}
	}, 10_000)
})
