// oxlint-disable eslint/max-lines

import type { APIRoute } from 'astro'

import { config } from '#/server/config'
import { guardBody } from '#/server/guard-body'
import { route } from '#/server/http'
import { logLimit } from '#/server/limit-log'
import { BODY_LIMITS, readBodyLimited, subjectKey, tooManyRequests } from '#/server/limits'
import { counter, gauge } from '#/server/metrics'
import { upstreamFetch } from '#/server/upstream-fetch'

import { logUpstream } from './proxy-logging'
import { acquireStream, budgetRetryAfter, countBytes } from './proxy-quota'
import { observeSabr, type SabrResponseScanner } from './sabr-logging'
import { proxyGate } from './ticket-gate'

/**
 * Same-origin proxy (`/player/proxy/*`) for the Google hosts the in-browser player still talks to:
 * googlevideo for media and SABR, youtube.com for timedtext (captions). InnerTube and BotGuard are
 * the server's business now. The browser sends the target host in `__host`. Only the headers in
 * `FORWARDED_REQUEST_HEADERS` are forwarded from the client request (no cookies, IP, referer,
 * origin).
 *
 * Only the host/path pairs in `ALLOWED_TARGETS` are relayed (everything else is a 404), on the
 * default port; redirects are re-checked against the same table.
 */

// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
const GOOGLEVIDEO_HOST = /^([a-z0-9-]+\.)*googlevideo\.com$/

/** What the player needs from Google, checked 2026-10-06 against VOD, SABR, live (sq/N) and captions. */
const ALLOWED_TARGETS: { host: RegExp; path: RegExp; post?: true }[] = [
	// POST is the SABR request body.
	// oxlint-disable-next-line eslint/require-unicode-regexp
	{ host: GOOGLEVIDEO_HOST, path: /^\/videoplayback$/, post: true },
	// Live sq/N segments, HLS segments and the 302s between rr hosts.
	// oxlint-disable-next-line eslint/require-unicode-regexp
	{ host: GOOGLEVIDEO_HOST, path: /^\/videoplayback\/.+/ },
	{
		// oxlint-disable-next-line eslint/require-unicode-regexp
		host: /^manifest\.googlevideo\.com$/,
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		path: /^\/api\/manifest\/(dash|hls_variant|hls_playlist)\//,
	},
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	{ host: /^(www\.)?youtube\.com$/, path: /^\/api\/timedtext$/ },
]

const FORWARDED_REQUEST_HEADERS = ['range', 'content-type']

const FORWARDED_RESPONSE_HEADERS = [
	'content-type',
	'content-range',
	'accept-ranges',
	'x-head-seqnum',
]

const MAX_REDIRECTS = 3

const TIMEOUT_MS = 60_000

const bytes = counter('proxy_bytes_total', 'Proxy response bytes relayed to clients')

const streams = gauge('proxy_streams', 'Concurrent videoplayback response streams')

bytes.inc(0)

streams.set(0)

// oxlint-disable-next-line eslint/max-params
function meteredBody(
	source: ReadableStream<Uint8Array> | null,
	playback: boolean,
	signal: AbortSignal,
	release: (() => void) | null,
	subject: string,
	scanner?: SabrResponseScanner,
): ReadableStream<Uint8Array> | null {
	if (source === null) {
		scanner?.finish()

		return null
	}

	const reader = guardBody(source).getReader()
	let finished = false
	let cancelled = false

	if (playback) {
		streams.inc()
	}

	function finish() {
		if (finished) {
			return
		}

		finished = true
		scanner?.finish()

		if (playback) {
			streams.inc(-1)
		}

		release?.()
		signal.removeEventListener('abort', abort)
	}

	function abort() {
		finish()
		// oxlint-disable-next-line eslint/no-empty-function, eslint/no-void
		void reader.cancel(signal.reason).catch(() => {})
	}

	signal.addEventListener('abort', abort, { once: true })

	if (signal.aborted) {
		abort()
	}

	return new ReadableStream(
		{
			async pull(controller) {
				try {
					const { done, value } = await reader.read()

					if (cancelled) {
						return
					}

					if (finished || done) {
						finish()
						controller.close()
					} else {
						bytes.inc(value.byteLength)
						countBytes(subject, value.byteLength, config.proxyDailyBytes)
						controller.enqueue(value)
						scanner?.push(value)
					}
				} catch (error) {
					finish()

					if (!cancelled) {
						controller.error(error)
					}
				}
			},
			async cancel(reason) {
				cancelled = true
				finish()

				// oxlint-disable-next-line eslint/no-empty-function
				await reader.cancel(reason).catch(() => {})
			},
		},
		// Count bytes only when the response consumer pulls, without prefetching another chunk.
		{ highWaterMark: 0 },
	)
}

/** Media bytes (as opposed to manifests and captions): the requests the stream cap and metrics count. */
export function isMedia(target: URL): boolean {
	// oxlint-disable-next-line eslint/require-unicode-regexp
	return GOOGLEVIDEO_HOST.test(target.hostname) && /^\/videoplayback(?:\/|$)/.test(target.pathname)
}

export function matchTarget(target: URL): (typeof ALLOWED_TARGETS)[number] | undefined {
	if (target.protocol !== 'https:' || target.port !== '') {
		return undefined
	}

	return ALLOWED_TARGETS.find(
		({ host, path }) => host.test(target.hostname) && path.test(target.pathname),
	)
}

function buildHeaders(request: Request, target: URL): Headers {
	const headers = new Headers()

	for (const name of FORWARDED_REQUEST_HEADERS) {
		const value = request.headers.get(name)

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (value) {
			headers.set(name, value)
		}
	}

	if (target.hostname.endsWith('youtube.com')) {
		headers.set('origin', 'https://www.youtube.com')
		headers.set('referer', 'https://www.youtube.com/')
	}

	return headers
}

/** Shared byte budget and stream cap for proxy and live VP9 requests. */
export function proxyStreamSlot(subject: string, media: boolean): (() => void) | Response | null {
	const resetIn = budgetRetryAfter(subject, config.proxyDailyBytes)

	if (resetIn !== null) {
		logLimit('proxy-daily-bytes', subject, resetIn)

		return tooManyRequests(resetIn)
	}

	const release = media ? acquireStream(subject) : null

	if (media && release === null) {
		logLimit('proxy-streams', subject, 1)

		return tooManyRequests(1)
	}

	return release
}

interface RelayOptions {
	/** Live segment redirects may only reach googlevideo media endpoints. */
	mediaOnly?: boolean
	contentType?: string
	retryForbidden?: (rejected: URL) => Promise<URL | null>
}

function allowedRelayTarget(target: URL, mediaOnly: boolean): boolean {
	return Boolean(
		matchTarget(target) &&
		(!mediaOnly ||
			(isMedia(target) &&
				target.hostname.endsWith('.googlevideo.com') &&
				target.username === '' &&
				target.password === '')),
	)
}

// oxlint-disable-next-line eslint/max-params
async function fetchRedirects(
	request: Request,
	target: URL,
	headers: Headers,
	body: Uint8Array | undefined,
	mediaOnly: boolean,
): Promise<{ upstream: Response; target: URL }> {
	const startedAt = performance.now()
	let next = target

	// oxlint-disable-next-line eslint/no-plusplus
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const rule = matchTarget(next)

		if (!allowedRelayTarget(next, mediaOnly) || (request.method === 'POST' && !rule?.post)) {
			return { upstream: new Response('target not allowed', { status: 502 }), target: next }
		}

		// IP-locked googlevideo URLs must use upstreamFetch; it never follows redirects itself.
		// oxlint-disable-next-line eslint/no-await-in-loop
		const upstream = await upstreamFetch(next, {
			method: request.method,
			headers,
			body,
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]),
		})

		if (!upstream.ok) {
			logUpstream({ target: next, status: upstream.status, startedAt })
		}

		const location = upstream.headers.get('location')

		if (upstream.status < 300 || upstream.status >= 400 || location === null) {
			return { upstream, target: next }
		}

		// oxlint-disable-next-line eslint/no-await-in-loop
		await upstream.body?.cancel()
		next = new URL(location, next)
	}

	return { upstream: new Response('too many redirects', { status: 502 }), target: next }
}

/**
 * Streams a validated upstream response. The body owns the slot after handoff; all other exits
 * release it here. A live URL's 403 can trigger one refresh while retaining the same slot.
 */
// oxlint-disable-next-line eslint/max-params
export async function relay(
	request: Request,
	target: URL,
	headers: Headers,
	body: Uint8Array | undefined,
	release: (() => void) | null,
	subject: string,
	options: RelayOptions = {},
): Promise<Response> {
	const startedAt = performance.now()
	let handedOff = false

	try {
		let result = await fetchRedirects(request, target, headers, body, options.mediaOnly ?? false)

		if (result.upstream.status === 403 && options.retryForbidden) {
			await result.upstream.body?.cancel()
			const refreshed = await options.retryForbidden(target)

			if (refreshed === null) {
				return new Response(null, { status: 404 })
			}

			result = await fetchRedirects(request, refreshed, headers, body, options.mediaOnly ?? false)
		}

		const { upstream, target: finalTarget } = result

		const responseHeaders = new Headers({
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff',
			// Nothing Google returns may ever run on our origin.
			'content-security-policy': "default-src 'none'; sandbox",
		})

		for (const name of FORWARDED_RESPONSE_HEADERS) {
			const value = upstream.headers.get(name)

			if (value !== null) {
				responseHeaders.set(name, value)
			}
		}

		if (options.contentType !== undefined) {
			responseHeaders.set('content-type', options.contentType)
		}

		// No accept-encoding is sent upstream, so the body arrives (and is passed on) unencoded.
		const length = upstream.headers.get('content-length')

		if (length !== null && !upstream.headers.has('content-encoding')) {
			responseHeaders.set('content-length', length)
		}

		const scanner = observeSabr(
			{ method: request.method, target, body, status: upstream.status },
			startedAt,
		)

		const stream = meteredBody(
			upstream.body,
			isMedia(finalTarget),
			request.signal,
			release,
			subject,
			scanner,
		)

		handedOff = stream !== null

		return new Response(stream, { status: upstream.status, headers: responseHeaders })
	} catch (error) {
		logUpstream({ target, status: 502, startedAt }, error)

		return new Response(null, { status: 502 })
	} finally {
		if (!handedOff) {
			release?.()
		}
	}
}

export const proxy: APIRoute = route.public(
	async ({ request, params, url, locals, clientAddress }) => {
		// Anonymous public-mode visitors need a valid ticket. The proxy can't bind it to a video id
		// (googlevideo URLs are opaque), so it checks the signature and expiry only.
		const caller = { request, user: locals.user, clientAddress }
		const refusal = proxyGate(caller)

		if (refusal) {
			return refusal
		}

		const subject = subjectKey(locals.user, request, clientAddress)
		const host = url.searchParams.get('__host')
		const path = params.path ?? ''

		if (host === null || host === '' || !URL.canParse(`https://${host}/${path}`)) {
			return new Response('host not allowed', { status: 400 })
		}

		const target = new URL(`https://${host}/${path}`)
		// Validate against the *normalized* host and path after URL resolution, not the raw path.
		// This prevents encoded traversals (e.g. ..%5C..) from bypassing the timedtext restriction,
		// Regardless of how different URL implementations decode backslashes.
		const rule = target.host === host ? matchTarget(target) : undefined

		if (!rule) {
			return new Response('not found', { status: 404 })
		}

		const { method } = request

		if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && rule.post)) {
			return new Response('method not allowed', {
				status: 405,
				headers: { allow: rule.post ? 'GET, HEAD, POST' : 'GET, HEAD' },
			})
		}

		for (const [key, value] of url.searchParams) {
			if (key !== '__host') {
				target.searchParams.append(key, value)
			}
		}

		const headers = buildHeaders(request, target)

		// A streamed body can only be sent once, so buffer it (capped) to be able to follow redirects.
		const body = method === 'POST' ? await readBodyLimited(request, BODY_LIMITS.proxy) : undefined

		const release = proxyStreamSlot(subject, isMedia(target))

		if (release instanceof Response) {
			return release
		}

		return relay(request, target, headers, body, release, subject)
	},
)
