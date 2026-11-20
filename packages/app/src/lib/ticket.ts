/** The request header that carries a playback ticket; never a URL parameter. */
export const TICKET_HEADER = 'x-sousvide-ticket'

/** The unix-seconds expiry of a ticket (`<iat>.<exp>.<videoId>.<signature>`), or 0 when malformed. */
export function ticketExpiry(ticket: string): number {
	return Number(ticket.split('.')[1]) || 0
}

/** The video a ticket was issued for. */
export function ticketVideoId(ticket: string): string {
	return ticket.split('.')[2] ?? ''
}
