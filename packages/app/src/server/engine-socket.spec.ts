import { connect, sleep } from 'bun'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { answerChecks, serveEngineSocket } from './engine-socket'

const SECRET = 'd'.repeat(64)

const dir = mkdtempSync(join(tmpdir(), 'sousvide-socket-'))

const path = join(dir, 'limits.sock')

const listener = serveEngineSocket(path, SECRET)

/** Opens a connection, sends `lines` (each with its newline) in one write, and collects what comes back until it closes or `expected` lines arrived. */
async function exchange(lines: string[], expected: number): Promise<string[]> {
	const { promise, resolve } = Promise.withResolvers<string[]>()
	let received = ''

	function done(): string[] {
		return received.split('\n').filter(Boolean)
	}

	const socket = await connect({
		unix: path,
		socket: {
			data(_socket, chunk) {
				received += chunk.toString()

				if (done().length >= expected) {
					resolve(done())
				}
			},
			close() {
				resolve(done())
			},
		},
	})

	socket.write(lines.map((line) => `${line}\n`).join(''))

	const answers = await promise
	socket.end()

	return answers
}

function checks(key: string): string {
	return JSON.stringify({ checks: [[key, 'progress', 'user:engine-socket-spec']] })
}

describe('engine socket', () => {
	afterAll(() => {
		listener.stop(true)
		rmSync(dir, { recursive: true, force: true })
	})

	it('answers each line of checks once the secret came first', async () => {
		const key = 'user:engine-socket-spec:progress'
		const lines = [SECRET, ...Array.from({ length: 61 }, () => checks(key))]

		const answers = await exchange(lines, 61)

		// The `progress` bucket holds 60
		expect(answers.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 'ok'))
		expect(Number(answers[60])).toBeGreaterThan(0)
	})

	it('closes a connection that doesn’t open with the secret, spending nothing', async () => {
		const key = 'user:engine-socket-spec:guess'

		expect(await exchange(['guess', checks(key)], 1)).toEqual([])
		expect(await exchange([SECRET, checks(key)], 1)).toEqual(['ok'])
	})

	it('answers bad to a line that is no limit check', () => {
		expect(answerChecks('nope')).toBe('bad')
		expect(answerChecks('{"checks":"x"}')).toBe('bad')
		expect(answerChecks(JSON.stringify({ checks: [['k', 'noSuchLimit', 'g']] }))).toBe('bad')
	})

	it('takes lines split across writes', async () => {
		const line = checks('user:engine-socket-spec:split')
		const { promise, resolve } = Promise.withResolvers<string>()

		const socket = await connect({
			unix: path,
			socket: {
				data(_socket, chunk) {
					resolve(chunk.toString())
				},
			},
		})

		socket.write(`${SECRET}\n${line.slice(0, 10)}`)
		socket.flush()
		await sleep(10)
		socket.write(`${line.slice(10)}\n`)

		expect(await promise).toBe('ok\n')
		socket.end()
	})
})
