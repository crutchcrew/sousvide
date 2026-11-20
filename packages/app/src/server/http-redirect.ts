import { serve } from 'bun'

/** Where a plain-HTTP request should go: the HTTPS origin, keeping its path and query. */
export function httpsLocation(request: Request, publicOrigin: URL): string {
	const { pathname, search } = new URL(request.url)

	return publicOrigin.origin + pathname + search
}

/**
 * The port the Node adapter listens on: SOUSVIDE_PORT, which `src/start.ts` hands it as PORT, else a
 * PORT set for the adapter directly, else the 7676 in astro.config.ts.
 */
export function adapterPort({
	sousvidePort,
	port,
}: {
	sousvidePort?: number
	port?: string
}): number {
	return sousvidePort ?? (port === undefined || port === '' ? 7676 : Number(port))
}

/** Starts a listener that answers every request with a 308 to the HTTPS site, and nothing else. */
export function startHttpRedirect(options: {
	port: number
	hostname: string
	publicOrigin: string
}): void {
	const publicOrigin = new URL(options.publicOrigin)
	serve({
		port: options.port,
		hostname: options.hostname,
		fetch(request) {
			try {
				return new Response(null, {
					status: 308,
					headers: { Location: httpsLocation(request, publicOrigin) },
				})
			} catch {
				return new Response('Bad request.', { status: 400 })
			}
		},
	})
}
