import { env } from 'bun'

/*
 * Benchmarks only. With `SOUSVIDE_BENCH=1`, `SOUSVIDE_UPSTREAM_OVERRIDE` sends requests for Google's
 * hosts to a local mock, so `bench/` measures the server without reaching YouTube. Without
 * `SOUSVIDE_BENCH=1` the variable is never read and nothing here changes a request. The Rust engine
 * implements the same rules; `bench/README.md` is the reference for both.
 *
 * The value is a comma list of `pattern=base`:
 * - `pattern` is a hostname (`i.ytimg.com`), `*.` and a domain (`*.googlevideo.com`, any subdomain at
 *   any depth but not the domain itself), or `*` (any host).
 * - `base` is an http(s) URL without credentials, query or fragment.
 *
 * The most specific pattern wins: a hostname, then the longest `*.` domain, then `*`. A matched URL
 * becomes the base's origin, plus the base's path without its trailing slash, plus the original path
 * and query. The original port is dropped.
 */

const HOSTNAME = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u

interface Rules {
	exact: Map<string, URL>
	/** `*.` domains, longest first, each with its leading dot. */
	suffixes: [string, URL][]
	any: URL | null
}

export type UpstreamOverride = (url: URL) => URL | null

function parseBase(value: string, entry: string): URL {
	if (!URL.canParse(value)) {
		throw new Error(`SOUSVIDE_UPSTREAM_OVERRIDE: "${entry}": the base is not a URL`)
	}

	const base = new URL(value)

	if (
		(base.protocol !== 'http:' && base.protocol !== 'https:') ||
		base.username !== '' ||
		base.password !== '' ||
		base.search !== '' ||
		base.hash !== ''
	) {
		throw new Error(
			`SOUSVIDE_UPSTREAM_OVERRIDE: "${entry}": the base must be an http(s) URL without credentials, query or fragment`,
		)
	}

	return base
}

function addRule(rules: Rules, pattern: string, base: URL): void {
	const domain = pattern.startsWith('*.') ? pattern.slice(2) : pattern

	if (pattern !== '*' && !HOSTNAME.test(domain)) {
		throw new Error(`SOUSVIDE_UPSTREAM_OVERRIDE: "${pattern}" is not a host pattern`)
	}

	const taken =
		(pattern === '*' && rules.any !== null) ||
		rules.exact.has(pattern) ||
		rules.suffixes.some(([suffix]) => `*${suffix}` === pattern)

	if (taken) {
		throw new Error(`SOUSVIDE_UPSTREAM_OVERRIDE: "${pattern}" appears more than once`)
	}

	if (pattern === '*') {
		rules.any = base
	} else if (pattern.startsWith('*.')) {
		rules.suffixes.push([`.${domain}`, base])
	} else {
		rules.exact.set(pattern, base)
	}
}

/** Parses the override; throws on any malformed entry, so a typo can't send traffic to YouTube. */
export function parseUpstreamOverride(value: string): UpstreamOverride {
	const rules: Rules = { exact: new Map(), suffixes: [], any: null }

	for (const raw of value.split(',')) {
		const entry = raw.trim()

		if (entry === '') {
			continue
		}

		const separator = entry.indexOf('=')

		if (separator <= 0) {
			throw new Error(`SOUSVIDE_UPSTREAM_OVERRIDE: "${entry}" is not host=base`)
		}

		const pattern = entry.slice(0, separator).trim().toLowerCase()
		addRule(rules, pattern, parseBase(entry.slice(separator + 1).trim(), entry))
	}

	rules.suffixes.sort(([first], [second]) => second.length - first.length)

	return (url) => {
		const base =
			rules.exact.get(url.hostname) ??
			rules.suffixes.find(([suffix]) => url.hostname.endsWith(suffix))?.[1] ??
			rules.any

		if (base === null) {
			return null
		}

		return new URL(
			`${base.origin}${base.pathname.replace(/\/+$/u, '')}${url.pathname}${url.search}`,
		)
	}
}

/** The override in effect for this environment: null unless `SOUSVIDE_BENCH=1` and a value is set. */
export function upstreamOverrideFrom(
	source: Record<string, string | undefined>,
): UpstreamOverride | null {
	const value = source.SOUSVIDE_UPSTREAM_OVERRIDE

	if (source.SOUSVIDE_BENCH !== '1' || value === undefined || value.trim() === '') {
		return null
	}

	return parseUpstreamOverride(value)
}

const override = upstreamOverrideFrom(env)

/** The URL to request instead of `url`: the override's target, or `url` itself. */
export function upstreamTarget(url: URL): URL {
	return override?.(url) ?? url
}

/**
 * `fetch` with the override applied. The response keeps the original URL, because callers check it
 * against their allow-lists (Astro's `remotePatterns`). Redirects the mock answers are followed
 * against the mock, not mapped again.
 */
export function overrideFetch(rewrite: UpstreamOverride, original: typeof fetch): typeof fetch {
	async function overridden(
		input: Parameters<typeof fetch>[0],
		init?: Parameters<typeof fetch>[1],
	): Promise<Response> {
		const url = new URL(input instanceof Request ? input.url : input)
		const target = rewrite(url)

		if (target === null) {
			const response = await original(input, init)

			return response
		}

		const response = await original(
			input instanceof Request ? new Request(target, input) : target,
			init,
		)

		Object.defineProperty(response, 'url', { value: url.href })

		return response
	}

	return Object.assign(overridden, { preconnect: original.preconnect.bind(original) })
}

/** Routes the process's `fetch` through the override. Called once from `src/start.ts`. */
export function installUpstreamOverride(): void {
	if (override !== null) {
		globalThis.fetch = overrideFetch(override, globalThis.fetch)
	}
}
