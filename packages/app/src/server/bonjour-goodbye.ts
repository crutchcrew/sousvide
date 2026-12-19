import type { Answer, Transport } from './bonjour-transport'

const SEND_TIMEOUT_MS = 250

/** Sends the goodbye records and waits briefly for the send, so shutdown can close the socket after. */
export async function sendGoodbye(socket: Transport, records: Answer[]): Promise<void> {
	const sent = Promise.withResolvers<true>()

	const timer = setTimeout(() => {
		sent.resolve(true)
	}, SEND_TIMEOUT_MS)

	try {
		socket.respond(records, () => {
			sent.resolve(true)
		})
		await sent.promise
	} catch {
		// Shutdown still closes the socket when sending fails.
	} finally {
		clearTimeout(timer)
	}
}
