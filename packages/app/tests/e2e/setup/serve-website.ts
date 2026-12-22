import { env, file, serve, sleep } from 'bun'

/*
 * Serves the built website (`packages/website/dist`) the way GitHub Pages does: a file, a folder's
 * `index.html`, and otherwise the one `404.html` with status 404.
 */
const dist = new URL('../../../../website/dist', import.meta.url).pathname

async function isFile(path: string) {
	try {
		const stats = await file(path).stat()

		return stats.isFile()
	} catch {
		return false
	}
}

/*
 * Sends the 404 page in two parts and pauses after the header, as a slow connection can, so the
 * header's islands load and hydrate before the rest of the page, and its scripts, arrive.
 */
async function notFound() {
	const html = await file(`${dist}/404.html`).text()
	const split = html.indexOf('</header>')

	const body = new ReadableStream({
		async start(controller) {
			controller.enqueue(html.slice(0, split))
			await sleep(1000)
			controller.enqueue(html.slice(split))
			controller.close()
		},
	})

	return new Response(body, {
		status: 404,
		headers: { 'Content-Type': 'text/html; charset=utf-8' },
	})
}

export const server = serve({
	hostname: '127.0.0.1',
	port: Number(env.E2E_WEBSITE_PORT),
	async fetch(request) {
		// The URL parser has already resolved `..`; the site's paths need no decoding.
		const path = `${dist}${new URL(request.url).pathname}`

		for (const candidate of [path, `${path.replace(/\/$/u, '')}/index.html`]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- The second stat only runs when the first misses.
			if (await isFile(candidate)) {
				return new Response(file(candidate))
			}
		}

		return notFound()
	},
})
