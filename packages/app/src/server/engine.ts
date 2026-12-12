import { env } from 'bun'

import { constantTimeEqual } from './constant-time'

/*
 * Running behind sousvide-engine (`engine/README.md`), the Rust front door. The engine starts this
 * server on loopback with a random `SOUSVIDE_ENGINE_SECRET` and sends that secret in
 * `X-Sousvide-Engine` on every request it forwards, together with the client it resolved
 * (`X-Forwarded-For`) and its own scheme (`X-Forwarded-Proto`). Those headers count only when the
 * secret matches. Without the engine, `SOUSVIDE_ENGINE_SECRET` is unset and nothing here changes
 * behavior.
 */

const ENGINE_HEADER = 'x-sousvide-engine'

const PROBE_HEADER = 'x-sousvide-probe'

/**
 * The limit keys the engine spent in this process for a request before it handed the request over
 * (`engine/src/api/limits.rs`), each `encodeURIComponent`-encoded, comma-separated. The engine drops
 * any copy a client sends.
 */
const SPENT_HEADER = 'x-sousvide-spent'

/** How far this server trusts what a request says about where it came from. */
export interface EngineTrust {
	/** Whether this server runs behind the engine. */
	readonly behind: boolean
	/** Whether the request was forwarded by the engine: it carries the engine's secret. */
	fromEngine: (request: Request) => boolean
	/**
	 * Whether `X-Forwarded-For` may be read at all: always without the engine (the
	 * `SOUSVIDE_TRUST_PROXY` rules decide), and behind it only on requests the engine forwarded, so
	 * another local process can't pass itself off as a client.
	 */
	forwardingTrusted: (request: Request) => boolean
	/**
	 * The scheme the client used (`https:` when the engine terminated TLS), for a request the engine
	 * forwarded; `null` otherwise, when the request URL's own scheme applies.
	 */
	forwardedProtocol: (request: Request) => 'http:' | 'https:' | null
	/** The engine's own health probes, which the request metrics leave out (the engine counts them). */
	isEngineProbe: (request: Request) => boolean
	/**
	 * The limit keys the engine already spent here for this request (`X-Sousvide-Spent`), for a
	 * request it forwarded after spending; `null` for any other request.
	 */
	spentKeys: (request: Request) => Set<string> | null
}

function decodeKey(key: string): string | null {
	try {
		return decodeURIComponent(key)
	} catch {
		return null
	}
}

/** The trust rules for an engine with `secret`, or for no engine when it is absent. */
export function engineTrust(secret?: string): EngineTrust {
	function fromEngine(request: Request): boolean {
		return (
			secret !== undefined && constantTimeEqual(secret, request.headers.get(ENGINE_HEADER) ?? '')
		)
	}

	return {
		behind: secret !== undefined,
		fromEngine,
		forwardingTrusted: (request) => secret === undefined || fromEngine(request),
		forwardedProtocol(request) {
			if (!fromEngine(request)) {
				return null
			}

			const proto = request.headers.get('x-forwarded-proto')

			if (proto === 'https') {
				return 'https:'
			}

			return proto === 'http' ? 'http:' : null
		},
		isEngineProbe: (request) => request.headers.has(PROBE_HEADER) && fromEngine(request),
		spentKeys(request) {
			const spent = request.headers.get(SPENT_HEADER)

			if (spent === null || spent === '' || !fromEngine(request)) {
				return null
			}

			const keys = spent.split(',').map((key) => decodeKey(key))

			return new Set(keys.filter((key) => key !== null))
		},
	}
}

// Read once, like config.ts: the engine sets these before this process starts
export const engine = engineTrust(
	env.SOUSVIDE_ENGINE_SECRET === '' ? undefined : env.SOUSVIDE_ENGINE_SECRET,
)

/** Whether the engine in front terminates TLS, which makes the site HTTPS (`config.https`). */
export const engineTerminatesTls = engine.behind && env.SOUSVIDE_ENGINE_TLS === 'on'

const owned = new Set(
	(env.SOUSVIDE_ENGINE_OWNS ?? '')
		.split(',')
		.map((feature) => feature.trim())
		.filter(Boolean),
)

/**
 * Whether the engine has taken `feature` over (`proxy`, `images`, `migrations`, `jobs:<name>`,
 * `api:<area>`), so the code here that did it stands down.
 */
export function engineOwns(feature: string, features: ReadonlySet<string> = owned): boolean {
	return features.has(feature)
}

/** Whether the engine has taken over any feature starting with `prefix`, such as `api:`. */
export function engineOwnsAny(prefix: string, features: ReadonlySet<string> = owned): boolean {
	return [...features].some((feature) => feature.startsWith(prefix))
}
