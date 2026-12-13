import { type } from 'arktype'

/** Only these fields may cross the diagnostics boundary; request data never does. */
const diagnosticEvent = type({
	t: 'number >= 0',
	type: "'stall-start' | 'stall-end' | 'stall-timeout' | 'shaka-error' | 'retry' | 'sabr-request' | 'seeking' | 'seeked' | 'variant' | 'waiting' | 'stalled' | 'video-error' | 'startstreaming' | 'endstreaming' | 'visibility' | 'online' | 'offline' | 'connection' | 'recovery' | 'quality-levels' | 'remote-state' | 'airplay-target'",
	'levels?': '0 <= number.integer <= 10000',
	'tracks?': '0 <= number.integer <= 10000',
	'withHeight?': '0 <= number.integer <= 10000',
	'sourceBelowMinimum?': 'boolean',
	'remote?': 'boolean',
	'remoteState?': "'connecting' | 'connected' | 'disconnected'",
	'disableRemotePlayback?': 'boolean',
	'wirelessDisabled?': 'boolean',
	'wireless?': 'boolean',
	'sources?': '0 <= number.integer <= 10000',
	'paused?': 'boolean',
	'loadMode?': '0 <= number.integer <= 3',
	'trigger?':
		"'streaming' | 'trackschanged' | 'variantchanged' | 'adaptation' | 'loaded' | 'playing' | 'remote'",
	'currentTime?': 'number',
	'buffered?': type(['number', 'number']).array().atMostLength(100),
	'readyState?': 'number',
	'height?': 'number',
	'bandwidth?': 'number',
	'estimatedBandwidth?': 'number',
	'durationMs?': 'number >= 0',
	'code?': 'number',
	'category?': 'number',
	'severity?': 'number',
	'data?': 'number[] <= 20',
	'rn?': 'number',
	'itag?': 'number',
	'activeAudioItag?': '0 <= number.integer <= 100000',
	'activeVideoItag?': '0 <= number.integer <= 100000',
	'sabrErrorType?': 'string <= 128',
	'seenItags?': 'number[] <= 10',
	'segmentStart?': 'number',
	'isInit?': 'boolean',
	'status?': 'number',
	'bytes?': 'number >= 0',
	'outcome?': "'media' | 'empty' | 'backoff' | 'redirect' | 'error'",
	'message?': "'Server streaming error' | 'Server backoff' | 'Empty response' | 'Network error'",
	'attempt?': 'number >= 0',
	'ms?': 'number >= 0',
	'hidden?': 'boolean',
	'online?': 'boolean',
	'downlink?': 'number',
	'rtt?': 'number',
	'saveData?': 'boolean',
	'action?':
		"'retryStreaming' | 'reload' | 'sabr-context-reload' | 'sabr-enforcement-reload' | 'sabr-attestation-fallback' | 'ticket-renew' | 'url-expiry-reload'",
}).onUndeclaredKey('reject')

export const diagnosticBatch = type({
	sessionId: 'string.uuid',
	videoId: /^[-\w]{11}$/u,
	protocol: "'sabr' | 'dash' | 'hls'",
	userAgent: 'string <= 1024',
	events: diagnosticEvent.array().atMostLength(500),
}).onUndeclaredKey('reject')

export type DiagnosticEvent = typeof diagnosticEvent.infer

export type DiagnosticType = DiagnosticEvent['type']

export type DiagnosticProtocol = typeof diagnosticBatch.infer.protocol
