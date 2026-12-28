import { randomInt } from 'node:crypto'
import type { RemoteInfo } from 'node:dgram'

import { invariant } from '@crutchcrew/invariant'
import multicastDns from 'multicast-dns'

import { OutgoingAddress, outgoingAddress, type FindAddress } from './bonjour-address'
import { sendGoodbye } from './bonjour-goodbye'
import { asError, errorCode, limitedWarn, unavailable } from './bonjour-log'
import {
	bonjourAddresses,
	bonjourLabel,
	bonjourRecords,
	conflictsWithInstance,
	dnsName,
	instanceDomain,
	randomHost,
	replyToQuestions,
} from './bonjour-records'
import {
	ANY,
	type Answer,
	type BonjourInstance,
	type BonjourOptions,
	type Transport,
} from './bonjour-transport'

export { bonjourAddresses, bonjourLabel, bonjourRecords } from './bonjour-records'

// Warnings come from the network, so they are capped for the life of the process.
const warn = limitedWarn(5)

const MDNS_PORT = 5353

const PROBE_INTERVAL_MS = 250

const REANNOUNCE_DELAY_MS = 1000

const MAX_ATTEMPTS = 10

class BonjourResponder {
	public readonly ready = Promise.withResolvers<string>()
	private readonly options: BonjourOptions
	private readonly address: OutgoingAddress
	private readonly socket: Transport
	private readonly questionTimes = new Map<string, number>()
	private host = randomHost()
	private label: string
	private attempt = 1
	private conflicts = 0
	private probes = 0
	private timer: ReturnType<typeof setTimeout> | undefined
	private readonly warnAboutSend = limitedWarn(5)
	private probed = false
	private announced = false
	private warned = false
	private closing: Promise<void> | undefined

	public constructor(
		options: BonjourOptions,
		createMdns: (options: multicastDns.Options) => Transport,
		findAddress: FindAddress,
	) {
		this.options = options
		this.address = new OutgoingAddress(findAddress, options.mdns?.interface)
		this.label = options.name
		this.socket = createMdns({
			bind: '0.0.0.0',
			...options.mdns,
			ttl: options.mdns === undefined ? 255 : 1,
		})
		this.ready.promise.catch(() => null)

		this.socket.on('error', (error) => {
			this.fail(asError(error))
		})
		this.socket.on('warning', (error) => {
			warn(error.message)
		})
		this.socket.on(
			'ready',
			this.guarded(() => {
				this.address.refresh()
				this.scheduleProbe()
			}),
		)
		this.socket.on('query', this.guarded(this.answer.bind(this)))
		this.socket.on('response', this.guarded(this.checkConflicts.bind(this)))
		this.socket.on(
			'networkInterface',
			this.guarded(() => {
				this.address.refresh()

				if (this.probed) {
					this.announce()
				}
			}),
		)
	}

	// Covers exceptions thrown synchronously by a handler. An exception from encoding a packet is
	// thrown later inside multicast-dns and is not caught here. The announced names are validated in
	// config, so encoding does not fail on them.
	private guarded<Args extends unknown[]>(
		action: (...args: Args) => void,
	): (...args: Args) => void {
		return (...args) => {
			if (this.closing !== undefined) {
				return
			}

			try {
				action(...args)
			} catch (error) {
				this.fail(asError(error))
			}
		}
	}

	private fail(error: NodeJS.ErrnoException): void {
		if (this.closing === undefined) {
			invariant.warn(`[bonjour] not announcing: ${error.code ?? error.message}`)
			this.ready.reject(error)
			// Peers may already hold the records, so withdraw them if probing had finished.
			this.close(this.probed).catch(() => null)
		}
	}

	private schedule(action: () => void, delay: number): void {
		this.timer = setTimeout(this.guarded(action), delay)
	}

	private scheduleProbe(): void {
		clearTimeout(this.timer)
		this.probes = 0
		const interval = this.options.probeIntervalMs ?? PROBE_INTERVAL_MS
		this.schedule(this.probe.bind(this), randomInt(interval + 1))
	}

	private probe(): void {
		if (this.probes === 3) {
			this.probed = true
			this.announce()
			this.schedule(this.announce.bind(this), this.options.reannounceDelayMs ?? REANNOUNCE_DELAY_MS)
			this.ready.resolve(this.label)

			return
		}

		this.socket.query({
			questions: [
				{ name: instanceDomain(this.label), type: ANY },
				{ name: this.host, type: ANY },
			],
		})
		this.probes += 1
		this.schedule(this.probe.bind(this), this.options.probeIntervalMs ?? PROBE_INTERVAL_MS)
	}

	private records(ttl?: number) {
		return bonjourRecords({ ...this.options, label: this.label, host: this.host }, ttl)
	}

	// The first send that works makes the instance announced and lets it answer queries. Once probing
	// ended, stopping sends a goodbye even if that first send is still in flight.
	private announce(): void {
		this.send(this.records(), () => {
			if (!this.announced) {
				this.announced = true
				invariant.log(
					`[bonjour] announcing "${this.label}" on port ${this.options.port} for ${this.options.origin}`,
				)
			}
		})
	}

	private send(packet: Answer[] | multicastDns.ResponseOutgoingPacket, sent?: () => void): void {
		this.socket.respond(packet, (error) => {
			if (this.closing !== undefined) {
				return
			}

			if (error) {
				this.warnAboutSend(`announcement send failed: ${errorCode(error)}`)

				return
			}

			sent?.()
		})
	}

	private checkConflicts(response: multicastDns.ResponsePacket): void {
		const records = [...response.answers, ...response.authorities, ...response.additionals]
		const domain = dnsName(instanceDomain(this.label))
		const instanceRecords = records.filter((record) => dnsName(record.name) === domain)

		if (this.probed) {
			this.warnAboutConflict(instanceRecords)

			return
		}

		const hostConflict = records.some((record) => dnsName(record.name) === this.host)

		if (instanceRecords.length === 0 && !hostConflict) {
			return
		}

		// Instance and host conflicts share one startup budget, so interference cannot keep probing forever.
		if (this.conflicts === MAX_ATTEMPTS - 1) {
			this.fail(new Error(`name is still in use after ${MAX_ATTEMPTS} attempts`))

			return
		}

		this.conflicts += 1

		if (instanceRecords.length > 0) {
			this.attempt += 1
			this.label = bonjourLabel(this.options.name, this.attempt)
		}

		if (hostConflict) {
			this.host = randomHost()
		}

		this.scheduleProbe()
	}

	private warnAboutConflict(records: Answer[]): void {
		const ownRecords = this.records()

		if (!this.warned && records.some((record) => conflictsWithInstance(record, ownRecords))) {
			this.warned = true

			invariant.warn(`[bonjour] another responder is using "${this.label}"`)
		}
	}

	private answer(query: multicastDns.QueryPacket, source: RemoteInfo): void {
		if (!this.announced || source.port !== (this.options.mdns?.port ?? MDNS_PORT)) {
			return
		}

		const reply = replyToQuestions(
			query.questions,
			{ records: this.records(), address: this.address.current },
			this.questionTimes,
		)

		if (reply.answers.length > 0) {
			this.send(reply)
		}
	}

	public async stop(): Promise<void> {
		await this.close(this.probed)
	}

	private async close(goodbye: boolean): Promise<void> {
		this.closing ??= Promise.resolve().then(async () => {
			clearTimeout(this.timer)
			this.address.stop()
			this.ready.reject(new Error('Bonjour stopped before announcing'))

			try {
				if (goodbye) {
					await sendGoodbye(this.socket, [
						...this.records(0),
						...bonjourAddresses(this.host, this.address.current, 0),
					])
				}
			} finally {
				await new Promise<void>((resolve) => {
					this.socket.destroy(resolve)
				}).catch(() => null)
			}
		})

		await this.closing
	}
}

export function startBonjour(
	options: BonjourOptions,
	createMdns: (options: multicastDns.Options) => Transport = multicastDns,
	findAddress: FindAddress = outgoingAddress,
): BonjourInstance {
	try {
		const responder = new BonjourResponder(options, createMdns, findAddress)

		return { ready: responder.ready.promise, stop: async () => responder.stop() }
	} catch (error) {
		return unavailable(error)
	}
}
