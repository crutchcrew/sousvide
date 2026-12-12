import { Agent as PlainAgent, request as plainRequest } from 'node:http'
import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'

import { upstreamTarget } from './upstream-override'

/**
 * `googlevideo` stream URLs are locked to the IP that asked for them (`ip=` in the URL), and every
 * request the player makes goes out from this server. Bun's `fetch` picks IPv4 or IPv6 per
 * connection (it ignores `family` and `dns.setDefaultResultOrder`), so on a dual-stack host the
 * player request and the segment requests can leave from different addresses, and googlevideo
 * answers 503 until it hands out an `ipbypass` redirect. `node:https` honours `family`, so all
 * upstream traffic is pinned to IPv4.
 */
const FAMILY = 4

const agent = new Agent({ keepAlive: true, family: FAMILY })

// Only the benchmark override (`SOUSVIDE_UPSTREAM_OVERRIDE`) points upstream requests at plain HTTP.
const plainAgent = new PlainAgent({ keepAlive: true, family: FAMILY })

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

export interface UpstreamInit {
	method: string
	headers: Headers
	body?: Uint8Array
	signal?: AbortSignal
}

/**
 * Minimal `fetch` over `node:https`: never follows redirects and never decodes the body (no
 * `accept-encoding` is sent unless the caller sets one).
 */
// oxlint-disable-next-line typescript/promise-function-async
export function upstreamFetch(url: URL, init: UpstreamInit): Promise<Response> {
	return new Promise((resolve, reject) => {
		const { signal } = init

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (signal?.aborted) {
			// oxlint-disable-next-line typescript/no-unsafe-assignment
			const { reason } = signal
			reject(reason instanceof Error ? reason : new Error(String(reason)))

			return
		}

		const target = upstreamTarget(url)
		const plain = target.protocol === 'http:'

		const req = (plain ? plainRequest : request)(
			target,
			{
				method: init.method,
				headers: Object.fromEntries(init.headers),
				family: FAMILY,
				agent: plain ? plainAgent : agent,
			},
			(res) => {
				const headers = new Headers()

				for (const [name, value] of Object.entries(res.headers)) {
					if (value === undefined) {
						continue
					}

					for (const item of Array.isArray(value) ? value : [value]) {
						headers.append(name, item)
					}
				}

				const status = res.statusCode ?? 502
				const hasBody = init.method !== 'HEAD' && !NULL_BODY_STATUSES.has(status)

				if (!hasBody) {
					res.resume()
				}

				// `node:stream/web` and the DOM declare separate (runtime-identical) ReadableStream types.
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
				const body = hasBody ? (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>) : null
				resolve(
					new Response(body, {
						status,
						statusText: res.statusMessage,
						headers,
					}),
				)
			},
		)

		// oxlint-disable-next-line eslint/func-style, typescript/no-unsafe-argument
		const abort = () => req.destroy(signal?.reason)
		// oxlint-disable-next-line typescript/strict-void-return
		signal?.addEventListener('abort', abort, { once: true })
		// oxlint-disable-next-line typescript/strict-void-return
		req.on('close', () => signal?.removeEventListener('abort', abort))
		req.on('error', reject)
		req.end(init.body)
	})
}
