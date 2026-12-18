import { diagnosticEvent } from '@sousvide/player/diagnostics'
import { type } from 'arktype'

/** What a load uploads to `/player/diagnostics`: its engine's events, with the session they came from. */
export const diagnosticBatch = type({
	sessionId: 'string.uuid',
	videoId: /^[-\w]{11}$/u,
	protocol: "'sabr' | 'dash' | 'hls'",
	userAgent: 'string <= 1024',
	events: diagnosticEvent.array().atMostLength(500),
}).onUndeclaredKey('reject')
