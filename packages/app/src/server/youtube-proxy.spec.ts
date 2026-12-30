import { file, spawn } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { connect, type AddressInfo, type Socket } from 'node:net'
import process from 'node:process'
import { gzipSync } from 'node:zlib'

import type { JsonValue } from '#/lib/json'

const FIXTURES = new URL('../../tests/fixtures/youtube-proxy/', import.meta.url)

const compressed = gzipSync('raw compressed bytes')

const certificate = {
	key: await file(new URL('key.pem', FIXTURES)).text(),
	cert: await file(new URL('cert.pem', FIXTURES)).text(),
}

const google = Array.from({ length: 6 }, (_, index) => index)

/** Loopback listeners can be forbidden (some sandboxes); the suite then cannot prove anything. */
async function canListen(): Promise<boolean> {
	const probe = createHttpServer()

	return new Promise((resolve) => {
		probe.once('error', () => {
			resolve(false)
		})
		probe.listen(0, '127.0.0.1', () => {
			probe.close(() => {
				resolve(true)
			})
		})
	})
}

function portOf(server: Server): number {
	// A TCP server's address is an object once it listens.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	return (server.address() as AddressInfo).port
}

async function listen(server: Server, sockets: Set<Socket>): Promise<number> {
	server.on('connection', (socket) => {
		sockets.add(socket)
		socket.on('close', () => {
			sockets.delete(socket)
		})
	})

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject)
		server.listen(0, '127.0.0.1', resolve)
	})

	return portOf(server)
}

describe.skipIf(!(await canListen()))('YouTube proxy transports', () => {
	const sockets = new Set<Socket>()
	let originPort = 0

	const origin = createHttpsServer(certificate, (request, response) => {
		const path = request.url ?? ''

		if (path === '/gzip') {
			response.writeHead(200, { 'content-encoding': 'gzip', 'content-length': compressed.length })
			response.end(compressed)
		} else if (path === '/redirect') {
			response.writeHead(302, { location: '/never-follow' })
			response.end()
		} else if (path === '/stream') {
			response.writeHead(200)
			response.write('first')
		} else if (path === '/headers') {
			response.end(
				JSON.stringify({
					userAgent: request.headers['user-agent'] ?? null,
					accept: request.headers.accept ?? null,
					acceptEncoding: request.headers['accept-encoding'] ?? null,
				}),
			)
		} else if (path === '/post') {
			request.pipe(response)
		} else if (['/204', '/205', '/304'].includes(path)) {
			response.writeHead(Number(path.slice(1)))
			response.end()
		} else {
			response.end('local origin')
		}
	})

	/** Starts a local CONNECT proxy whose recorded tunnels are isolated to one concurrent test. */
	async function withProxy<T>(
		run: (proxyPort: number, tunnels: string[]) => Promise<T>,
	): Promise<T> {
		const tunnels: string[] = []
		const proxySockets = new Set<Socket>()

		// Only CONNECT is answered: that is all a client sends a proxy for an https URL.
		const proxy = createHttpServer((_request, response) => {
			response.writeHead(502)
			response.end()
		})

		proxy.on('connect', (request, socket, head) => {
			tunnels.push(request.url ?? '')

			const target = connect(originPort, '127.0.0.1', () => {
				socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
				target.write(head)
				socket.pipe(target)
				target.pipe(socket)
			})

			target.on('error', () => {
				socket.destroy()
			})
			socket.on('error', () => {
				target.destroy()
			})
			socket.on('close', () => {
				target.destroy()
			})
		})

		const port = await listen(proxy, proxySockets)

		try {
			return await run(port, tunnels)
		} finally {
			for (const socket of proxySockets) {
				socket.destroy()
			}

			proxy.close()
		}
	}

	/** Runs the fixture in a process of its own: see its header for why. */
	async function worker(mode: string, proxyPort: number | null): Promise<JsonValue> {
		const child = spawn(
			[process.execPath, new URL('worker.ts', FIXTURES).pathname, mode, `${originPort}`],
			{
				env: {
					...process.env,
					SOUSVIDE_YOUTUBE_PROXY: proxyPort === null ? '' : `http://127.0.0.1:${proxyPort}`,
					SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: '',
					NODE_EXTRA_CA_CERTS: new URL('cert.pem', FIXTURES).pathname,
				},
				stdout: 'pipe',
				stderr: 'pipe',
			},
		)

		const [stdout, stderr, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		])

		if (code !== 0) {
			throw new Error(stderr)
		}

		return JSON.parse(stdout)
	}

	beforeAll(async () => {
		originPort = await listen(origin, sockets)
	})

	afterAll(() => {
		for (const socket of sockets) {
			socket.destroy()
		}

		origin.close()
	})

	it.concurrent('tunnels upstreamFetch to a Google host and keeps its raw, streaming contract', async () => {
		await withProxy(async (proxyPort, tunnels) => {
			expect(await worker('raw', proxyPort)).toEqual({
				bytes: [...compressed],
				encoding: 'gzip',
				redirect: 302,
				location: '/never-follow',
				empty: [
					[204, true],
					[205, true],
					[304, true],
				],
				head: true,
				posted: 'payload',
				// Nothing but what the caller named: no Bun user agent and no accept-encoding.
				sent: { userAgent: '', accept: '', acceptEncoding: null },
				first: 'first',
				aborted: true,
			})
			expect(tunnels.length).toBeGreaterThan(0)
			expect(tunnels.every((host) => host === `www.youtube.com:${originPort}`)).toBe(true)
		})
	})

	it.concurrent('routes the fetch InnerTube is given through the proxy', async () => {
		await withProxy(async (proxyPort, tunnels) => {
			expect(await worker('innertube', proxyPort)).toEqual({ text: 'local origin' })
			expect(tunnels).toEqual([`www.youtube.com:${originPort}`])
		})
	})

	it.concurrent('keeps both transports direct without the setting', async () => {
		expect(await worker('direct', null)).toEqual({
			upstream: 'local origin',
			wrapper: 'local origin',
			google: google.map(() => null),
			thirdParty: [null, null, null, null],
		})
	})

	it.concurrent('selects the proxy for every Google host and never for a third party', async () => {
		await withProxy(async (proxyPort, tunnels) => {
			expect(await worker('thirdparty', proxyPort)).toEqual({
				upstream: 'local origin',
				wrapper: 'local origin',
				google: google.map(() => `http://127.0.0.1:${proxyPort}`),
				thirdParty: [null, null, null, null],
			})
			expect(tunnels).toHaveLength(0)
		})
	})
})
