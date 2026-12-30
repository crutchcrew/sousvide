import { invariant } from '@crutchcrew/invariant'
import { Utils } from 'youtubei.js'

import { collect, gauge } from './metrics'
import { overlapsRotation, rotationMark } from './youtube-proxy-rotation'

const circuitState = gauge('circuit_state', 'Upstream circuit: 0 closed, 1 half-open, 2 open')

collect('circuits', () => {
	for (const [upstream, state] of Object.entries(circuitStates())) {
		// oxlint-disable-next-line eslint/no-nested-ternary
		circuitState.set(state === 'closed' ? 0 : state === 'half-open' ? 1 : 2, { upstream })
	}
})

export type Upstream =
	| 'rss'
	/** The feeds of one kind of upload: undocumented, so their failures never pause subscription refreshes. */
	| 'rss-uploads'
	| 'innertube-browse'
	| 'innertube-player'
	| 'innertube-player-ios'
	/** The video document's `/player` calls: apart from browse, whose `/next` YouTube refuses, and from playback. */
	| 'innertube-document'
	/** Chat polls: they are many, and must not open the circuit of the pages. */
	| 'innertube-chat'
	| 'botguard'
	| 'timedtext'

type CircuitState = 'closed' | 'open' | 'half-open'

interface Circuit {
	state: CircuitState
	failures: number
	openedAt: number
	probing: boolean
	generation: number
}

const RSS_THRESHOLD = 3

const RSS_COOLDOWN_MS = 10 * 60_000

const DEFAULT_THRESHOLD = 5

const DEFAULT_COOLDOWN_MS = 60_000

const upstreams = [
	'rss',
	'rss-uploads',
	'innertube-browse',
	'innertube-player',
	'innertube-player-ios',
	'innertube-document',
	'innertube-chat',
	'botguard',
	'timedtext',
] as const satisfies Upstream[]

declare global {
	var sousvideUpstreamCircuits: Record<Upstream, Circuit> | undefined
}

// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
globalThis.sousvideUpstreamCircuits ??= Object.fromEntries(
	upstreams.map((upstream) => [
		upstream,
		{ state: 'closed', failures: 0, openedAt: 0, probing: false, generation: 0 },
	]),
) as Record<Upstream, Circuit>

const circuits = globalThis.sousvideUpstreamCircuits

// Register new keys when Astro reloads this module while retaining the global registry.
for (const upstream of upstreams) {
	if (!Object.hasOwn(circuits, upstream)) {
		circuits[upstream] = {
			state: 'closed',
			failures: 0,
			openedAt: 0,
			probing: false,
			generation: 0,
		}
	}
}

export class CircuitOpenError extends Error {
	public readonly upstream: Upstream

	public constructor(upstream: Upstream) {
		super(`${upstream} circuit is open`)
		this.name = 'CircuitOpenError'
		this.upstream = upstream
	}
}

/** HTTP failures from transports that don't provide their own typed status error. */
export class UpstreamHttpError extends Error {
	public readonly status: number

	public constructor(status: number, message = `HTTP ${status}`) {
		super(message)
		this.name = 'UpstreamHttpError'
		this.status = status
	}
}

function transition(upstream: Upstream, state: CircuitState): void {
	const circuit = circuits[upstream]

	if (circuit.state === state) {
		return
	}

	circuit.state = state
	invariant.warn(
		`[upstream] ${upstream}: ${state}${state === 'open' ? ` (${circuit.failures} failures)` : ''}`,
	)
}

function stateOf(upstream: Upstream): CircuitState {
	const circuit = circuits[upstream]
	const cooldown = upstream === 'rss' ? RSS_COOLDOWN_MS : DEFAULT_COOLDOWN_MS

	if (circuit.state === 'open' && Date.now() - circuit.openedAt >= cooldown) {
		transition(upstream, 'half-open')
	}

	return circuit.state
}

/** Bun fetch uses TypeError; the IPv4 node:https transport uses Error with the same codes. */
function hasTransportCode(error: Error): boolean {
	return (
		!(error instanceof DOMException) &&
		'code' in error &&
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Transport errors use string codes; DOMException numeric codes are excluded.
		typeof error.code === 'string' &&
		// oxlint-disable-next-line eslint/require-unicode-regexp
		/^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH|EHOSTUNREACH|ConnectionRefused|ConnectionClosed|FailedToOpenSocket)$|^UND_ERR_/.test(
			error.code,
		)
	)
}

/** Only transport failures count; caller cancellation and parser/domain errors do not. */
export function isUpstreamFailure(cause: unknown, depth = 0): boolean {
	if (!(cause instanceof Error) || depth > 5) {
		return false
	}

	if (cause instanceof CircuitOpenError) {
		return false
	}

	if (cause instanceof DOMException) {
		if (cause.name === 'AbortError') {
			return false
		}

		if (cause.name === 'TimeoutError') {
			return true
		}
	}

	if (cause instanceof UpstreamHttpError) {
		return cause.status >= 500 && cause.status < 600
	}

	if (cause instanceof Utils.InnertubeError && !(cause instanceof Utils.ParsingError)) {
		// `youtubei.js`'s HTTPClient exposes the status in the message; info holds the raw body.
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		const status = Number(/\bstatus code (\d{3})\b/i.exec(cause.message)?.[1])

		if (Number.isFinite(status)) {
			return status >= 500 && status < 600
		}
	}

	if (hasTransportCode(cause)) {
		return true
	}

	if (
		cause instanceof TypeError &&
		// oxlint-disable-next-line eslint/require-unicode-regexp
		/fetch failed|failed to fetch|network|unable to connect|connection|socket/i.test(cause.message)
	) {
		return true
	}

	return isUpstreamFailure(cause.cause, depth + 1)
}

function countFailure(upstream: Upstream, probe: boolean): void {
	const circuit = circuits[upstream]
	circuit.failures += 1
	const threshold = upstream === 'rss' ? RSS_THRESHOLD : DEFAULT_THRESHOLD

	if (probe || circuit.failures >= threshold) {
		circuit.openedAt = Date.now()
		circuit.generation += 1
		transition(upstream, 'open')
	}
}

// oxlint-disable-next-line eslint/max-statements
export async function guard<T>(
	upstream: Upstream,
	fn: () => Promise<T>,
	options?: { retry?: boolean },
): Promise<T> {
	const circuit = circuits[upstream]
	const state = stateOf(upstream)

	if (state === 'open' || (state === 'half-open' && circuit.probing)) {
		throw new CircuitOpenError(upstream)
	}

	const probe = state === 'half-open'

	if (probe) {
		circuit.probing = true
	}

	const { generation } = circuit
	const mark = rotationMark()

	try {
		let value: T

		try {
			value = await fn()
		} catch (error) {
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			if (!options?.retry || probe || !isUpstreamFailure(error)) {
				throw error
			}

			// oxlint-disable-next-line eslint/no-promise-executor-return, typescript/strict-void-return
			await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 400))

			if (circuit.generation !== generation || circuit.state !== 'closed') {
				throw new CircuitOpenError(upstream)
			}

			value = await fn()
		}

		if (circuit.generation === generation) {
			circuit.failures = 0
			transition(upstream, 'closed')
		}

		return value
	} catch (error) {
		if (circuit.generation === generation) {
			if (isUpstreamFailure(error)) {
				// A proxy changing its address drops every request in flight: not the upstream's failure.
				if (!overlapsRotation(mark)) {
					countFailure(upstream, probe)
				}
			} else if (!(error instanceof CircuitOpenError)) {
				circuit.failures = 0
				transition(upstream, 'closed')
			}
		}

		throw error
	} finally {
		if (probe) {
			circuit.probing = false
		}
	}
}

export function circuitStates(): Record<Upstream, CircuitState> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	return Object.fromEntries(upstreams.map((upstream) => [upstream, stateOf(upstream)])) as Record<
		Upstream,
		CircuitState
	>
}

/**
 * Skip feed work while either feed circuit is open, allowing half-open circuits to send a probe.
 */
export function isYoutubeDegraded(): boolean {
	return stateOf('rss') === 'open' || stateOf('innertube-browse') === 'open'
}

/** Show the site-wide banner while the browse circuit is open. */
export function isBrowseDegraded(): boolean {
	return stateOf('innertube-browse') === 'open'
}

/** Show the feed notice until the RSS circuit closes. */
export function isRssDegraded(): boolean {
	return stateOf('rss') !== 'closed'
}
