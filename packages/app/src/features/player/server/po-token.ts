// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { playerInvariant } from '@sousvide/player/errors'
import { BotGuardClient } from 'bgutils-js/botguard'
import type { WebPoSignalOutput } from 'bgutils-js/shared-types'
import type { DOMWindow } from 'jsdom'

import { captureResponse } from '#/server/canary-response'
import { onShutdown } from '#/server/lifecycle'
import { counter, histogram } from '#/server/metrics'
import { guard, UpstreamHttpError } from '#/server/upstream'
import { upstreamFetch } from '#/server/upstream-fetch'
import { onProxyRotation } from '#/server/youtube-proxy-rotation'

import { buildURL, getHeaders, parseLooseJSON, u8ToBase64, USER_AGENT } from 'bgutils-js/utils'

/**
 * Mints PO (proof of origin) tokens, which googlevideo requires for WEB client SABR streams: without
 * one it only serves the first minute (`streamProtectionStatus: 2`) and backs off the client.
 *
 * Tokens come from YouTube's BotGuard VM, run here in an isolated jsdom window. The challenge
 * has to be the one embedded in the youtube.com page (`ytAtN`), with that page's `ytcfg` exposed as
 * `yt.config_`: tokens minted from the standalone WAA `Create` challenge are accepted by
 * `GenerateIT` but ignored by googlevideo. Minting server side keeps the integrity token on the same
 * IP as every other request the player makes (they all go through the /proxy route).
 */

/** YouTube's WAA request key for the web player. */
const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo'

/** Refresh this long before the integrity token's estimated expiry. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000

/** Retry a failed setup no sooner than this, so a broken challenge doesn't hammer YouTube. */
const RETRY_AFTER_MS = 30 * 1000

const IGNORED_TOKEN_WINDOW_MS = 2 * 60 * 1000

const IGNORED_TOKEN_COOLDOWN_MS = 10 * 60 * 1000

const MAX_ISSUED_TOKENS = 1024

const mintDuration = histogram('po_token_mint_duration_seconds', 'PO token mint duration')

const mintFailures = counter('po_token_mint_failures_total', 'Failed PO token mints')

const ignoredTokens = counter(
	'po_token_ignored_total',
	'SABR responses ignoring a supplied PO token',
)

const createDuration = histogram('po_minter_create_duration_seconds', 'PO minter creation duration')

const createFailures = counter('po_minter_create_failures_total', 'Failed PO minter creations')

mintFailures.inc(0)

ignoredTokens.inc(0)

createFailures.inc(0)

type MintFunction = (
	contentBinding: Uint8Array,
) => Promise<Uint8Array | undefined> | Uint8Array | undefined

/** BotGuard's first signal output: exchanges an integrity token for a minter. */
type GetMintFunction = (integrityToken: Uint8Array) => Promise<MintFunction | undefined>

interface Minter {
	mint: MintFunction
	expiresAt: number
	window: DOMWindow
	shutdown: () => void
}

let current: Minter | null = null

let pending: Promise<Minter> | null = null

let lastFailure = 0

/** Counts the proxy's addresses, so a minter built across a change of address is told apart. */
let addressGeneration = 0

let stopped = false

let ignoredReports: number[] = []

let lastInvalidation: number | null = null

const issuedTokens = new Set<string>()

export function reportIgnoredToken(token: Uint8Array | undefined): void {
	if (!token || !issuedTokens.has(token.toBase64({ alphabet: 'base64url' }))) {
		return
	}

	ignoredTokens.inc()
	const now = Date.now()

	if (
		stopped ||
		!current ||
		(lastInvalidation !== null && now - lastInvalidation < IGNORED_TOKEN_COOLDOWN_MS)
	) {
		return
	}

	ignoredReports = ignoredReports.filter(
		(reportedAt) => now - reportedAt <= IGNORED_TOKEN_WINDOW_MS,
	)
	ignoredReports.push(now)

	if (ignoredReports.length < 3) {
		return
	}

	current.expiresAt = 0
	lastInvalidation = now
	ignoredReports = []
	invariant.warn('[po-token] googlevideo ignores the minted tokens; recreating the minter')
}

async function fetchText(
	url: string,
	init: { method?: string; headers?: HeadersInit; body?: string } = {},
) {
	const response = await upstreamFetch(new URL(url), {
		method: init.method ?? 'GET',
		headers: new Headers(init.headers),
		body: init.body === undefined ? undefined : new TextEncoder().encode(init.body),
		signal: AbortSignal.timeout(15_000),
	})

	await captureResponse(response)

	if (!response.ok) {
		throw new UpstreamHttpError(response.status, `${url}: HTTP ${response.status}`)
	}

	return response.text()
}

async function createMinter(): Promise<Minter> {
	const startedAt = performance.now()

	try {
		return await buildMinter()
	} catch (error) {
		createFailures.inc()
		throw error
	} finally {
		createDuration.observe((performance.now() - startedAt) / 1000)
	}
}

/* BotGuard's window listeners call EventTarget methods on `this`, so `window`, `globalThis` and `this`
 * must be one object carrying jsdom's EventTarget brand. Older Bun releases gave the vm a separate global
 * proxy that jsdom never branded; Bun 1.4.5 does not, and jsdom 31.3 drops its global proxy handling.
 * Fail setup loudly if a runtime splits them again rather than mint tokens googlevideo ignores. */
function assertSingleGlobal(window: DOMWindow): void {
	playerInvariant(
		window.eval('globalThis') === window && window.eval('this') === window,
		'jsdom window and its vm global differ; BotGuard listeners would lose their EventTarget brand',
	)
}

export async function createBotGuardWindow(): Promise<DOMWindow> {
	/* Loaded with the first minter: it takes about 40 MB and 200 ms, which starting the server shouldn't. */
	const { JSDOM, requestInterceptor } = await import('jsdom')

	/*
	 * BotGuard is evaluated into the window; the window has nothing to load by itself. A request of its
	 * own would leave past `upstreamFetch`, so neither through the YouTube proxy nor pinned to IPv4:
	 * it is refused and logged.
	 */
	const refuseWindowRequests = requestInterceptor((request) => {
		invariant.warn(`[po-token] refused a request from the BotGuard window: ${request.url}`)

		return new Response(null, { status: 404 })
	})

	/* `happy-dom` is fingerprinted by BotGuard since 2026-10-08: GenerateIT rejects it or issues tokens
	 * that googlevideo ignores. runScripts 'outside-only' gives window.eval in jsdom's own realm, so the
	 * server process gets no window/document globals. */
	const { window } = new JSDOM(
		'<!DOCTYPE html><html lang="en"><head><title></title></head><body></body></html>',
		{
			url: 'https://www.youtube.com/',
			referrer: 'https://www.youtube.com/',
			resources: { userAgent: USER_AGENT, interceptors: [refuseWindowRequests] },
			runScripts: 'outside-only',
			pretendToBeVisual: true,
		},
	)

	try {
		assertSingleGlobal(window)

		return window
	} catch (error) {
		window.close()
		throw error
	}
}

async function buildMinter(): Promise<Minter> {
	const page = await fetchText('https://www.youtube.com/', {
		headers: { accept: '*/*', 'accept-language': 'en-US,en;q=0.7', 'user-agent': USER_AGENT },
	})

	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const ytcfg = /ytcfg\.set\(({.+?})\);/s.exec(page)?.[1]
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const attestation = /window\.ytAtN\(\s*({[\s\S]*?})\s*\)/.exec(page)?.[1]
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	playerInvariant(ytcfg && attestation, 'BotGuard challenge not found in the youtube.com page')

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const challenge = parseLooseJSON(attestation).R?.bgChallenge

	// oxlint-disable-next-line typescript/no-unsafe-assignment
	const interpreterUrl =
		// oxlint-disable-next-line typescript/no-unsafe-member-access
		challenge?.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue

	// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/strict-boolean-expressions
	playerInvariant(challenge?.program && interpreterUrl, 'Incomplete BotGuard challenge')
	// oxlint-disable-next-line typescript/no-unsafe-argument
	const interpreter = await fetchText(new URL(interpreterUrl, 'https://www.youtube.com/').href)

	const window = await createBotGuardWindow()

	let client: BotGuardClient | undefined

	try {
		Object.assign(window, { yt: { config_: JSON.parse(ytcfg) } })
		// `jsdom` has no canvas; BotGuard only needs getContext() not to throw.
		window.HTMLCanvasElement.prototype.getContext = () => null
		window.eval(interpreter)

		client = await BotGuardClient.create({
			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			program: challenge.program,
			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			globalName: challenge.globalName,
			globalObject: window,
		})
		const signalOutput: WebPoSignalOutput = []
		const snapshot = await client.snapshot({ webPoSignalOutput: signalOutput })

		// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
		const [integrityToken, ttlSecs, refreshThresholdSecs] = JSON.parse(
			await fetchText(buildURL('GenerateIT', true), {
				method: 'POST',
				headers: getHeaders(),
				body: JSON.stringify([REQUEST_KEY, snapshot]),
			}),
		) as [string | null, number, number, string]

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		playerInvariant(integrityToken, 'BotGuard attestation was rejected')

		// `bgutils`' WebPoMinter would do this, but its `instanceof` checks fail across realms.
		// SAFETY: BotGuard's first signal output is its mint getter; the typeof invariant below rejects anything else it returns.
		const getMint = signalOutput[0] as GetMintFunction | undefined
		const mint = await getMint?.(toWindowBytes(window, base64UrlToBytes(integrityToken)))
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		playerInvariant(typeof mint === 'function', 'BotGuard returned no minter')

		const lifetimeMs = (ttlSecs - Math.max(refreshThresholdSecs || 0, 0)) * 1000

		return {
			mint,
			expiresAt: Date.now() + Math.max(lifetimeMs - REFRESH_MARGIN_MS, 60_000),
			window,
			shutdown: () => {
				// oxlint-disable-next-line eslint/no-void
				void closeBotGuard(window, client).catch((error) => {
					invariant.warn('[po-token] shutdown failed:', error)
				})
			},
		}
	} catch (error) {
		await closeBotGuard(window, client).catch((shutdownError) => {
			invariant.warn('[po-token] shutdown failed:', shutdownError)
		})
		throw error
	}
}

async function closeBotGuard(window: DOMWindow, client: BotGuardClient | undefined): Promise<void> {
	try {
		await client?.shutdown()
	} finally {
		window.close()
	}
}

/** Integrity tokens mix both base64 alphabets and may pad with `.` (as bgutils' `base64ToU8` accepts). */
function base64UrlToBytes(value: string): Uint8Array {
	return Uint8Array.fromBase64(value.replaceAll('-', '+').replaceAll('_', '/').replaceAll('.', '='))
}

/** Copies bytes into an array of the jsdom realm, which is what the VM's functions expect. */
function toWindowBytes(window: DOMWindow, bytes: Uint8Array): Uint8Array {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
	const WindowUint8Array = (window as unknown as { Uint8Array: Uint8ArrayConstructor }).Uint8Array

	return WindowUint8Array.from(bytes)
}

async function getMinter(factory = createMinter): Promise<Minter> {
	if (stopped) {
		throw new Error('PO token minter is shut down')
	}

	if (current && Date.now() < current.expiresAt) {
		return current
	}

	if (pending) {
		return pending
	}

	playerInvariant(
		// oxlint-disable-next-line typescript/prefer-nullish-coalescing
		current || !(Date.now() - lastFailure < RETRY_AFTER_MS),
		'PO token minter unavailable, retrying shortly',
	)

	const builtFor = addressGeneration

	const building = guard('botguard', factory)
		.then(async (minter) => {
			if (stopped) {
				minter.shutdown()
				throw new Error('PO token minter is shut down')
			}

			// The address changed while this one was built: its integrity token is for the old one.
			if (builtFor !== addressGeneration) {
				minter.shutdown()

				return getMinter(factory)
			}

			current?.shutdown()
			current = minter
			issuedTokens.clear()
			lastFailure = 0
			ignoredReports = []

			return minter
		})
		.catch((error) => {
			if (builtFor !== addressGeneration) {
				throw error
			}

			lastFailure = Date.now()

			// A stale minter is better than none: keep serving it until a refresh succeeds.
			if (current) {
				invariant.warn('[po-token] refresh failed, keeping the previous minter:', error)

				return current
			}

			throw error
		})
		.finally(() => {
			// After a rotation another build may have taken its place.
			if (pending === building) {
				pending = null
			}
		})

	pending = building

	return building
}

/**
 * Mints a web-safe base64 PO token bound to `contentBinding` (a video id for playback).
 */
export async function mintPoToken(contentBinding: string, factory = createMinter): Promise<string> {
	// Minting is local (no network), so only minter creation goes through the BotGuard circuit: a
	// stale minter must keep working while that circuit is open.
	const startedAt = performance.now()

	try {
		const minter = await getMinter(factory)

		const result = await minter.mint(
			toWindowBytes(minter.window, new TextEncoder().encode(contentBinding)),
		)

		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		playerInvariant(result && typeof result.length === 'number', 'BotGuard minted no token')

		const token = u8ToBase64(Uint8Array.from(result), true)

		// An asynchronous mint can finish after its minter has already been replaced.
		if (minter === current) {
			issuedTokens.delete(token)
			issuedTokens.add(token)

			if (issuedTokens.size > MAX_ISSUED_TOKENS) {
				const oldest = issuedTokens.values().next().value

				if (oldest !== undefined) {
					issuedTokens.delete(oldest)
				}
			}
		}

		return token
	} catch (error) {
		mintFailures.inc()
		throw error
	} finally {
		mintDuration.observe((performance.now() - startedAt) / 1000)
	}
}

/** Starts BotGuard ahead of the first playback. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function warmUpPoTokens() {
	getMinter().catch((error) => {
		invariant.warn('[po-token] warm-up failed:', error)
	})
}

export function minterStatus(): 'ready' | 'starting' | 'retrying' | 'failed' {
	if (stopped) {
		return 'failed'
	}

	if (current) {
		return 'ready'
	}

	if (pending || !lastFailure) {
		return 'starting'
	}

	return Date.now() - lastFailure < RETRY_AFTER_MS ? 'retrying' : 'failed'
}

export function shutdownMinter(): void {
	stopped = true
	current?.shutdown()
	current = null
	issuedTokens.clear()
}

onShutdown(shutdownMinter)

// The integrity token belongs to the address that asked for it. Its minter goes at once, unlike an
// expired one that serves until its replacement is ready: without a new one, playback falls back to a
// cold start token.
onProxyRotation(() => {
	addressGeneration += 1
	current?.shutdown()
	current = null
	pending = null
	lastFailure = 0
	issuedTokens.clear()
})
