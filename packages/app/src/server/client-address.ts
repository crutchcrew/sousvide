import type { APIContext } from 'astro'
import { AstroErrorData } from 'astro/errors'

/** The socket peer the adapter recorded, or null when it had none. */
function peerAddress(context: Pick<APIContext, 'clientAddress'>): string | null {
	try {
		return context.clientAddress
	} catch (error) {
		if (error instanceof Error && error.name === AstroErrorData.ClientAddressNotAvailable.name) {
			return null
		}

		throw error
	}
}

/**
 * The answer to a request whose client closed the connection before it could be served, leaving
 * it no address. A client that resets right after sending its request still reaches the server:
 * Bun's `node:http` hands it over with the socket destroyed and `remoteAddress` gone (measured on
 * Bun 1.4.4). The Node adapter then records no address and aborts the request's signal, and the
 * first read of `clientAddress` threw `ClientAddressNotAvailable` into the error log as a 500. No
 * one is left to read an answer, so the request runs no route and gets an empty 499, nginx's
 * "client closed request", which only the request metrics see.
 *
 * An open request without an address is not expected and still fails on that read. Every anonymous
 * limit is keyed by the address, so a shared fallback key would let one caller spend everyone's
 * budget, and serving the request unkeyed would skip the limits altogether.
 */
export function closedResponse(
	context: Pick<APIContext, 'clientAddress' | 'isPrerendered' | 'request'>,
): Response | null {
	const closed =
		!context.isPrerendered && context.request.signal.aborted && peerAddress(context) === null

	return closed ? new Response(null, { status: 499 }) : null
}
