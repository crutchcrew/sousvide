import type { RemoteInfo } from 'node:dgram'

import type multicastDns from 'multicast-dns'

import type { BonjourService } from './bonjour-records'

// SAFETY: dns-packet's wire codec accepts ANY (255), which its RecordType declaration omits.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The codec supports this question type.
export const ANY = 'ANY' as multicastDns.QueryOutgoingPacket['questions'][number]['type']

type MdnsOptions = Required<Pick<multicastDns.Options, 'port' | 'ip' | 'interface'>>

export type Answer = multicastDns.ResponseOutgoingPacket['answers'][number]

interface TransportEvents {
	error: [NodeJS.ErrnoException]
	ready: []
	query: [multicastDns.QueryPacket, RemoteInfo]
	response: [multicastDns.ResponsePacket]
	networkInterface: []
	warning: [Error]
}

export interface Transport {
	on: <Event extends keyof TransportEvents>(
		event: Event,
		listener: (...args: TransportEvents[Event]) => void,
	) => void
	query: (packet: multicastDns.QueryOutgoingPacket) => void
	respond: (
		packet: Answer[] | multicastDns.ResponseOutgoingPacket,
		callback?: (error?: Error | null) => void,
	) => void
	destroy: (callback: () => void) => void
}

export interface BonjourOptions extends BonjourService {
	mdns?: MdnsOptions
	/** Override the RFC 6762 probe interval (250 ms) in tests. */
	probeIntervalMs?: number
	/** Override the RFC 6762 second-announcement delay (1000 ms) in tests. */
	reannounceDelayMs?: number
}

export interface BonjourInstance {
	ready: Promise<string>
	stop: () => Promise<void>
}
