import { listen, type Socket, type UnixSocketListener } from 'bun'
import { rmSync } from 'node:fs'

import { type } from 'arktype'

import { constantTimeEqual } from './constant-time'
import { limitsBody, spendNamedChecks } from './engine-limit-checks'

/*
 * The engine's limit spends on a Unix socket of their own (`SOUSVIDE_ENGINE_SOCKET`, in a directory
 * only the engine's user can open), served by `start.ts` before Astro loads. The engine spends a
 * bucket this process owns on every request that declares one (`engine/src/api/limits.rs`), and
 * `POST /api/engine/limits` costs an HTTP request through the adapter and the whole middleware;
 * this is the same `checkLimits` without either.
 *
 * A connection carries lines of text. The first is the per-boot secret, and a wrong one closes the
 * connection. Each later line is a `{"checks":[[key, limit, group], …]}` and gets one line back:
 * `ok` to go ahead, the `Retry-After` seconds, or `bad` for a line that is no such body (nothing is
 * spent then). The engine keeps a few connections open and sends one line at a time on each.
 */

/** A line is a few limit checks: longer input without a newline is no client of ours. */
const MAX_LINE_BYTES = 64 * 1024

interface Connection {
	authorized: boolean
	decoder: TextDecoder
	input: string
	/** Answers the socket hasn't taken yet: ASCII, so its length is its byte count. */
	output: string
}

/** The answer to one line of checks: `ok`, the seconds to wait, or `bad`. */
export function answerChecks(line: string): string {
	let value: unknown

	try {
		value = JSON.parse(line)
	} catch {
		return 'bad'
	}

	const body = limitsBody(value)

	if (body instanceof type.errors) {
		return 'bad'
	}

	const retryAfter = spendNamedChecks(body.checks)

	if (retryAfter === undefined) {
		return 'bad'
	}

	return retryAfter === null ? 'ok' : String(retryAfter)
}

function flush(socket: Socket<Connection>): void {
	const connection = socket.data

	if (connection.output === '') {
		return
	}

	const written = socket.write(connection.output)

	connection.output = written > 0 ? connection.output.slice(written) : connection.output
}

/** Answers every complete line in the connection's input; false when the connection must close. */
function answerLines(connection: Connection, secret: string): boolean {
	let newline = connection.input.indexOf('\n')

	while (newline !== -1) {
		const line = connection.input.slice(0, newline)
		connection.input = connection.input.slice(newline + 1)

		if (connection.authorized) {
			connection.output += `${answerChecks(line)}\n`
		} else if (constantTimeEqual(secret, line)) {
			connection.authorized = true
		} else {
			return false
		}

		newline = connection.input.indexOf('\n')
	}

	return connection.input.length <= MAX_LINE_BYTES
}

/** Serves the engine's limit spends on `path`, replacing a socket a previous run left there. */
export function serveEngineSocket(path: string, secret: string): UnixSocketListener<Connection> {
	rmSync(path, { force: true })

	return listen<Connection>({
		unix: path,
		socket: {
			open(socket) {
				socket.data = {
					authorized: false,
					decoder: new TextDecoder(),
					input: '',
					output: '',
				}
			},
			data(socket, chunk) {
				const connection = socket.data
				connection.input += connection.decoder.decode(chunk, { stream: true })

				if (!answerLines(connection, secret)) {
					socket.end()

					return
				}

				flush(socket)
			},
			drain(socket) {
				flush(socket)
			},
		},
	})
}
