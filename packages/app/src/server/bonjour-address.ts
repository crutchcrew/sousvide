import { createSocket } from 'node:dgram'

import { invariant } from '@crutchcrew/invariant'

const MDNS_PORT = 5353

const MDNS_GROUP = '224.0.0.251'

export type FindAddress = () => Promise<string | undefined>

/**
 * The IPv4 address of the interface the OS sends multicast through. Connecting a UDP socket only
 * asks the routing table and sends nothing.
 */
export async function outgoingAddress(): Promise<string | undefined> {
	const socket = createSocket('udp4')

	try {
		const connected = Promise.withResolvers<true>()

		socket.once('error', connected.reject)
		socket.connect(MDNS_PORT, MDNS_GROUP, () => {
			connected.resolve(true)
		})
		await connected.promise

		const { address } = socket.address()

		return address === '0.0.0.0' ? undefined : address
	} catch {
		return undefined
	} finally {
		try {
			socket.close()
		} catch {
			// The socket is already closed.
		}
	}
}

/**
 * The only address an A record may carry: the one of the interface the reply leaves through, never
 * derived from who asked. Without a determinable address, replies carry no A record.
 */
export class OutgoingAddress {
	public current: string | undefined
	private stopped = false
	private warned = false

	private readonly find: FindAddress
	private readonly fixed: string | undefined

	public constructor(find: FindAddress, fixed: string | undefined) {
		this.find = find
		this.fixed = fixed
	}

	public refresh(): void {
		this.update().catch(() => null)
	}

	public stop(): void {
		this.stopped = true
	}

	private async update(): Promise<void> {
		let address: string | undefined

		try {
			address = this.fixed ?? (await this.find())
		} catch {
			address = undefined
		}

		if (this.stopped) {
			return
		}

		this.current = address

		if (address === undefined && !this.warned) {
			this.warned = true
			invariant.warn('[bonjour] no outgoing IPv4 address: answering without an A record')
		}
	}
}
