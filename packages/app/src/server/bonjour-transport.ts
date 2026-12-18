import type { RemoteInfo } from 'node:dgram'

import type multicastDns from 'multicast-dns'

export type Answer = multicastDns.ResponseOutgoingPacket['answers'][number]

interface TransportEvents {
	error: [NodeJS.ErrnoException]
	ready: []
	query: [multicastDns.QueryPacket, RemoteInfo]
	response: [multicastDns.ResponsePacket]
	networkInterface: []
}

export interface Transport {
	on: <Event extends keyof TransportEvents>(
		event: Event,
		listener: (...args: TransportEvents[Event]) => void,
	) => void
	query: (packet: multicastDns.QueryOutgoingPacket) => void
	respond: (packet: Answer[] | multicastDns.ResponseOutgoingPacket, callback?: () => void) => void
	destroy: (callback: () => void) => void
}
