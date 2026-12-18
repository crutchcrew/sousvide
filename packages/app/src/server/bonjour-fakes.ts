import { mock, type Mock } from 'bun:test'
import { EventEmitter } from 'node:events'

import type { Transport } from './bonjour-transport'

interface FakeSocket extends EventEmitter {
	query: Mock<Transport['query']>
	respond: Mock<Transport['respond']>
	destroy: Mock<Transport['destroy']>
}

/** A transport for tests. Sends succeed unless an error is queued in `failures`. */
export function fakeSocket(failures: Error[] = []): FakeSocket {
	// oxlint-disable-next-line unicorn/prefer-event-target -- The multicast-dns transport uses Node's EventEmitter API.
	return Object.assign(new EventEmitter(), {
		query: mock<Transport['query']>(),
		respond: mock<Transport['respond']>((_packet, callback) => {
			callback?.(failures.shift() ?? null)
		}),
		destroy: mock<Transport['destroy']>((done) => {
			done()
		}),
	})
}
