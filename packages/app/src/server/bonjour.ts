import { randomBytes, randomInt } from 'node:crypto'
import type { RemoteInfo } from 'node:dgram'

import { invariant } from '@crutchcrew/invariant'
import multicastDns from 'multicast-dns'

import { OutgoingAddress, outgoingAddress, type FindAddress } from './bonjour-address'
import {
	bonjourLabel,
	bonjourRecords,
	conflictsWithInstance,
	dnsName,
	instanceDomain,
	replyToQuestions,
	type BonjourService,
} from './bonjour-records'
import type { Answer, Transport } from './bonjour-transport'

export { bonjourAddresses, bonjourLabel, bonjourRecords } from './bonjour-records'

const MDNS_PORT = 5353

const PROBE_INTERVAL_MS = 250

// SAFETY: dns-packet's wire codec accepts ANY (255), which its RecordType declaration omits.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The codec supports this question type.
const ANY = 'ANY' as multicastDns.QueryOutgoingPacket['questions'][number]['type']

type MdnsOptions = Required<Pick<multicastDns.Options, 'port' | 'ip' | 'interface'>>

interface BonjourOptions extends BonjourService {
	mdns?: MdnsOptions
}

interface BonjourInstance {
	ready: Promise<string>
	stop: () => Promise<void>
}

function randomHost(): string {
	return `sousvide-${randomBytes(4).toString('hex')}.local`
}

class BonjourResponder {
	public readonly ready = Promise.withResolvers<string>()
	private readonly options: BonjourOptions
	private readonly address: OutgoingAddress
	private readonly socket: Transport
	private readonly questionTimes = new Map<string, number>()
	private host = randomHost()
	private label: string
	private attempt = 1
	private probes = 0
	private timer: ReturnType<typeof setTimeout> | undefined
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
			this.fail(error instanceof Error ? error : new Error('unexpected transport error'))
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

				if (this.announced) {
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
				this.fail(error instanceof Error ? error : new Error('unexpected transport error'))
			}
		}
	}

	private fail(error: NodeJS.ErrnoException): void {
		if (this.closing === undefined) {
			invariant.warn(`[bonjour] not announcing: ${error.code ?? error.message}`)
			this.ready.reject(error)
			this.close(false).catch(() => null)
		}
	}

	private schedule(action: () => void, delay: number): void {
		this.timer = setTimeout(this.guarded(action), delay)
	}

	private scheduleProbe(): void {
		clearTimeout(this.timer)
		this.probes = 0
		this.schedule(this.probe.bind(this), randomInt(PROBE_INTERVAL_MS + 1))
	}

	private probe(): void {
		if (this.probes === 3) {
			this.announce()
			this.announced = true
			this.schedule(this.announce.bind(this), 1000)
			invariant.log(
				`[bonjour] announcing "${this.label}" on port ${this.options.port} for ${this.options.origin}`,
			)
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
		this.schedule(this.probe.bind(this), PROBE_INTERVAL_MS)
	}

	private records(ttl?: number) {
		return bonjourRecords({ ...this.options, label: this.label, host: this.host }, ttl)
	}

	private announce(): void {
		this.socket.respond(this.records())
	}

	private checkConflicts(response: multicastDns.ResponsePacket): void {
		const records = [...response.answers, ...response.authorities, ...response.additionals]
		const domain = dnsName(instanceDomain(this.label))
		const instanceRecords = records.filter((record) => dnsName(record.name) === domain)

		if (this.announced) {
			this.warnAboutConflict(instanceRecords)

			return
		}

		const hostConflict = records.some((record) => dnsName(record.name) === this.host)

		if (instanceRecords.length === 0 && !hostConflict) {
			return
		}

		if (instanceRecords.length > 0) {
			if (this.attempt === 10) {
				this.fail(new Error('instance name is still in use after 10 attempts'))

				return
			}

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
			this.socket.respond(reply)
		}
	}

	public async stop(): Promise<void> {
		await this.close(this.announced)
	}

	private async close(goodbye: boolean): Promise<void> {
		this.closing ??= Promise.resolve().then(async () => {
			clearTimeout(this.timer)
			this.address.stop()
			this.ready.reject(new Error('Bonjour stopped before announcing'))

			try {
				if (goodbye) {
					await this.sendGoodbye()
				}
			} finally {
				await new Promise<void>((resolve) => {
					this.socket.destroy(resolve)
				}).catch(() => null)
			}
		})

		await this.closing
	}

	private async sendGoodbye(): Promise<void> {
		const sent = Promise.withResolvers<true>()

		const timer = setTimeout(() => {
			sent.resolve(true)
		}, PROBE_INTERVAL_MS)

		try {
			this.socket.respond(this.records(0), () => {
				sent.resolve(true)
			})
			await sent.promise
		} catch {
			// Shutdown still closes the socket when sending fails.
		} finally {
			clearTimeout(timer)
		}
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
		const failure: NodeJS.ErrnoException =
			error instanceof Error ? error : new Error('unexpected transport error')

		invariant.warn(`[bonjour] not announcing: ${failure.code ?? failure.message}`)

		const ready = Promise.reject<string>(failure)
		ready.catch(() => null)

		return {
			ready,
			stop: async () => {
				/* The socket never opened. */
			},
		}
	}
}
