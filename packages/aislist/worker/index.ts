import { BLOCKLIST_KEY, type ListStore, refreshBlocklist } from './blocklist'

export interface Env {
	LISTS: ListStore
}

interface CronEvent {
	cron: string
}

interface Context {
	waitUntil: (task: Promise<unknown>) => void
}

// Cloudflare turns an ETag weak when it compresses the response, and clients send that one back
function sameEtag(header: string | null, etag: string): boolean {
	const opaque = etag.replace(/^W\//u, '')

	return (header ?? '').split(',').some((tag) => tag.trim().replace(/^W\//u, '') === opaque)
}

async function serveBlocklist(request: Request, env: Env, context: Context): Promise<Response> {
	const { value, metadata } = await env.LISTS.getWithMetadata(BLOCKLIST_KEY, 'stream')

	// Only before the first refresh: this request starts it rather than leave the list out until the next cron run
	if (value === null) {
		context.waitUntil(refreshBlocklist(env.LISTS))

		return new Response('The list is being fetched\n', {
			status: 503,
			headers: { 'retry-after': '60', 'cache-control': 'no-store' },
		})
	}

	const etag = metadata?.etag ?? null
	const headers = new Headers({ 'cache-control': 'public, max-age=3600' })

	if (etag !== null) {
		headers.set('etag', etag)

		if (sameEtag(request.headers.get('if-none-match'), etag)) {
			await value.cancel()

			return new Response(null, { status: 304, headers })
		}
	}

	headers.set('content-type', 'application/json; charset=utf-8')

	if (request.method === 'HEAD') {
		await value.cancel()

		return new Response(null, { headers })
	}

	return new Response(value, { headers })
}

export default {
	async fetch(request: Request, env: Env, context: Context): Promise<Response> {
		if (new URL(request.url).pathname !== `/${BLOCKLIST_KEY}`) {
			return new Response('Not found\n', { status: 404 })
		}

		if (request.method !== 'GET' && request.method !== 'HEAD') {
			return new Response('Method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } })
		}

		return serveBlocklist(request, env, context)
	},

	async scheduled(_event: CronEvent, env: Env): Promise<void> {
		const refresh = await refreshBlocklist(env.LISTS)

		// oxlint-disable-next-line eslint/no-console -- Workers Logs collects the console.
		console.log(JSON.stringify(refresh))
	},
}
