/*
 * "sousvide" (a self-hosted YouTube front-end)
 * Copyright (C) 2026  Paul May
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { env, file } from 'bun'
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import process, { exit } from 'node:process'

import type * as nodeAdapter from '@astrojs/node/server.js'
import { invariant } from '@crutchcrew/invariant'

import { isAnnouncablePort } from './server/bonjour-records'
import { config } from './server/config'
import { createEarlyShutdown } from './server/early-shutdown'
import { adapterPort, startHttpRedirect } from './server/http-redirect'
import { loadPrecompressedAssets } from './server/precompressed-assets'
import { isShutdownRequested, onProcessShutdown } from './server/shutdown-hooks'

// Process entry (`bun src/start.ts`).
// The Node adapter reads SERVER_CERT_PATH/SERVER_KEY_PATH when dist/server/entry.mjs is first evaluated.
// That happens before any application code runs, so SOUSVIDE_TLS_CERT_PATH/SOUSVIDE_TLS_KEY_PATH are validated here.
// The adapter loads the files once: renewed certificates need a restart.
// This file is the only TLS wiring.
if (config.tls) {
	const files = [
		['SOUSVIDE_TLS_CERT_PATH', config.tls.certPath],
		['SOUSVIDE_TLS_KEY_PATH', config.tls.keyPath],
	] as const

	const readable = await Promise.all(
		files.map(
			async ([, path]) =>
				(await file(path)
					.bytes()
					.catch(() => null)) !== null,
		),
	)

	const unreadable = files.find((_, index) => !readable[index])

	if (unreadable !== undefined) {
		const [name, path] = unreadable
		invariant.error(`Invalid configuration:\n${name}: cannot read "${path}"`)
		exit(1)
	}

	env.SERVER_CERT_PATH = config.tls.certPath
	env.SERVER_KEY_PATH = config.tls.keyPath
	const { httpRedirectPort, publicOrigin } = config

	if (httpRedirectPort !== undefined && publicOrigin !== undefined) {
		const serverPort = adapterPort({ sousvidePort: config.port, port: env.PORT })

		if (httpRedirectPort === serverPort) {
			invariant.error(
				`Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: must differ from the port the server listens on, ${serverPort}`,
			)
			exit(1)
		}

		startHttpRedirect({
			port: httpRedirectPort,
			// An address set for the adapter applies to the redirect listener too
			hostname: config.host ?? env.HOST ?? '0.0.0.0',
			publicOrigin,
		})
	}
}

// The Node adapter reads HOST and PORT itself when its entry is evaluated
if (config.host !== undefined) {
	env.HOST = config.host
}

if (config.port !== undefined) {
	env.PORT = `${config.port}`
}

const port = adapterPort({ sousvidePort: config.port, port: env.PORT })

const autostart = env.ASTRO_NODE_AUTOSTART

const guardColdShutdown =
	config.bonjour !== undefined && isAnnouncablePort(port) && autostart !== 'disabled'

// Started below instead, with this file's request listener in front of the adapter's.
env.ASTRO_NODE_AUTOSTART = 'disabled'

// oxlint-disable-next-line typescript/no-unsafe-assignment -- Astro emits this file from the Node adapter server entry.
const entry: typeof nodeAdapter = await import(
	new URL('../dist/server/entry.mjs', import.meta.url).href
)

let serverDone: Promise<void> | undefined

if (autostart === undefined) {
	delete env.ASTRO_NODE_AUTOSTART
} else {
	env.ASTRO_NODE_AUTOSTART = autostart
}

if (autostart !== 'disabled') {
	const negotiateAsset = await loadPrecompressedAssets(
		new URL('../dist/client/_astro/', import.meta.url),
		'/_astro/',
	)

	const { server, done } = entry.startServer()

	serverDone = done

	// Astro imports the route and middleware on demand. Refuse requests before either can open SQLite.
	const httpServer = server.server
	// SAFETY: Node emits the HTTP request and response pair to every 'request' listener.
	const listeners = httpServer.listeners('request') as RequestListener[]

	httpServer.removeAllListeners('request')
	httpServer.on('request', (request: IncomingMessage, response: ServerResponse) => {
		if (guardColdShutdown && isShutdownRequested()) {
			response.writeHead(503, {
				'Retry-After': '5',
				Connection: 'close',
				'Cache-Control': 'no-store',
				'Content-Type': 'text/plain; charset=utf-8',
			})
			response.end('degraded\n')

			return
		}

		negotiateAsset(request, response)

		// The standalone listener uses the runtime host and port when constructing requests.
		for (const listener of listeners) {
			listener.call(httpServer, request, response)
		}
	})
}

// Astro loads the request lifecycle lazily. The wrapper owns signals until then.
const stopBeforeFirstRequest = createEarlyShutdown(() => {
	exit(0)
})

if (config.bonjour !== undefined) {
	if (guardColdShutdown) {
		// Before Bonjour starts: until a signal has a handler, it kills the process and skips the goodbye.
		process.on('SIGTERM', stopBeforeFirstRequest)
		process.on('SIGINT', stopBeforeFirstRequest)

		const { startBonjour } = await import('./server/bonjour')
		const bonjour = startBonjour({ ...config.bonjour, port })

		onProcessShutdown(bonjour.stop)
	} else if (autostart === 'disabled') {
		invariant.log('[bonjour] not announcing: ASTRO_NODE_AUTOSTART is disabled')
	} else {
		invariant.log('[bonjour] not announcing: the server listens on an OS-chosen port')
	}
}

if (serverDone !== undefined) {
	try {
		await serverDone
	} catch (error) {
		invariant.error(error)
		exit(1)
	}
}
