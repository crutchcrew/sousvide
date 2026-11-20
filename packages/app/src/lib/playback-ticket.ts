import { TICKET_HEADER } from './ticket'

/*
 * The playback ticket of the watch page in this browser (public mode, anonymous; null otherwise).
 * The player holds it and keeps it renewed. Every request under `/api/watch/<id>` and `/player/`
 * carries it: the server counts a request with a valid ticket once, on the page that minted it,
 * and not against the visitor's page budget again. Browser state only: the server never holds one.
 */
let ticket: string | null = null

export function holdTicket(value: string | null): void {
	ticket = value
}

/** The headers a request for the watch page's data carries: the current ticket, or none. */
export function ticketHeaders(): Record<string, string> {
	return ticket === null ? {} : { [TICKET_HEADER]: ticket }
}
