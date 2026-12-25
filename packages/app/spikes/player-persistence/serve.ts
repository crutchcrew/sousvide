/* Serves the built spike and its media, and writes each posted run to results/<label>.json. */
import { env, file, serve, write } from 'bun'
import { join } from 'node:path'
import { stdout } from 'node:process'

const root = import.meta.dirname

function log(line: string): void {
	stdout.write(`${line}\n`)
}

async function receive(request: Request, pathname: string): Promise<Response> {
	const body = await request.text()

	if (pathname === '/progress') {
		log(`${new Date().toISOString()} ${body}`)

		return new Response(null, { status: 204 })
	}

	const label = /^\/results\/(?<label>[\w-]{1,60})$/u.exec(pathname)?.groups?.label

	if (label === undefined) {
		return new Response('Bad label', { status: 400 })
	}

	await write(join(root, 'results', `${label}.json`), `${body}\n`)

	return new Response('ok')
}

const server = serve({
	// Loopback unless a phone has to reach it: `HOST=0.0.0.0 bun serve.ts`.
	hostname: env.HOST ?? '127.0.0.1',
	port: Number(env.PORT ?? 4474),
	async fetch(request, instance) {
		const { pathname } = new URL(request.url)

		// Shows whether a phone got here at all, and how far.
		if (!pathname.startsWith('/_astro/')) {
			log(`${instance.requestIP(request)?.address} ${request.method} ${pathname}`)
		}

		if (request.method === 'POST') {
			return receive(request, pathname)
		}

		// `new URL` has already resolved `..`; what is left encoded names no file here.
		const path = pathname.startsWith('/media/')
			? join(root, pathname)
			: join(root, 'dist', pathname.includes('.') ? pathname : `${pathname}/index.html`)

		const body = file(path)

		return (await body.exists())
			? new Response(body, { headers: { 'Cache-Control': 'no-store' } })
			: new Response(null, { status: 404 })
	},
})

log(server.url.href)
