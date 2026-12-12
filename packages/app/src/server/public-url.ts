import { config } from './config'
import { engine, type EngineTrust } from './engine'

/** Absolute links use the public origin when the request arrives through a reverse proxy. */
export function publicUrl(
	path: string,
	requestUrl: URL,
	publicOrigin: string | null | undefined = config.publicOrigin,
): string {
	return new URL(path, publicOrigin ?? requestUrl).href
}

/**
 * The URL the client asked for, for links built without `SOUSVIDE_PUBLIC_ORIGIN`. Astro trusts no
 * `Host` header (`security.allowedDomains` is unset), so `request.url` names this server's own
 * listener: `localhost` and the adapter's port. Behind sousvide-engine that listener is internal, and
 * the engine forwards the host and scheme the client used (`X-Forwarded-Host`, `X-Forwarded-Proto`),
 * which count only with its secret. Without the engine the request URL is kept, as before.
 */
export function clientUrl(request: Request, trust: EngineTrust = engine): URL {
	const url = new URL(request.url)
	const protocol = trust.forwardedProtocol(request)
	const host = request.headers.get('x-forwarded-host')

	if (protocol === null || host === null) {
		return url
	}

	let forwarded: URL

	try {
		forwarded = new URL(`${protocol}//${host}`)
	} catch {
		return url
	}

	// Only a bare host and port: anything that parses as more leaves the request URL alone
	if (
		forwarded.username !== '' ||
		forwarded.password !== '' ||
		forwarded.pathname !== '/' ||
		forwarded.search !== '' ||
		forwarded.hash !== ''
	) {
		return url
	}

	// A new URL rather than setting `host`: that keeps the old port when the new host has none
	forwarded.pathname = url.pathname
	forwarded.search = url.search

	return forwarded
}
