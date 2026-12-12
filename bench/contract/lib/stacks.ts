/* The two stacks a contract run compares, on their own ports, and what each one's Bun answered. */
import { env, file, serve, sleep, spawn, type Subprocess, write } from 'bun'
import { closeSync, openSync } from 'node:fs'
import { join } from 'node:path'

import { APP_DIR, appEnv, ROOT } from '../../lib/env'
import type { Profile } from './script'

/** Every response is built on this origin (`SOUSVIDE_PUBLIC_ORIGIN`), the same in both stacks. */
export const ORIGIN = 'http://sousvide.test'

/** For the stacks' Bun `/metrics` (32 characters at least, as the app requires). */
const METRICS_TOKEN = 'contract-metrics-token-0123456789abcdef'

function portBase(): number {
	const base = Number(env.CONTRACT_PORT_BASE ?? '18910')

	if (!Number.isInteger(base) || base < 1024 || base > 65_000) {
		throw new Error(`CONTRACT_PORT_BASE must be a port, not ${env.CONTRACT_PORT_BASE}`)
	}

	return base
}

const BASE = portBase()

export const STACKS = {
	/** Every API route answered by Bun. */
	ts: { public: BASE, web: BASE + 1 },
	/** The areas' routes answered by the engine. */
	engine: { public: BASE + 10, web: BASE + 11 },
} as const

export type StackName = keyof typeof STACKS

export interface Running {
	name: StackName
	process: Subprocess
	log: string
	url: string
}

export interface StackOptions {
	name: StackName
	/** Holds the stack's copy of the database and its log. */
	dir: string
	profile: Profile
	/** `SOUSVIDE_ENGINE_FEATURES`. */
	features: string
	/** The engine binary. */
	engine: string
}

/** `ENGINE_FEATURES` in engine/src/config.rs: the features the engine can serve. */
export async function engineFeatures(): Promise<string[]> {
	const source = await file(join(ROOT, 'engine/src/config.rs')).text()

	const block = /pub const ENGINE_FEATURES: &\[&str\] = &\[(?<list>[^\]]*)\]/u.exec(source)?.groups
		?.list

	if (block === undefined) {
		throw new Error('Cannot find ENGINE_FEATURES in engine/src/config.rs')
	}

	return [...block.matchAll(/"(?<name>[^"]+)"/gu)].map((match) => match.groups?.name ?? '')
}

async function portFree(port: number): Promise<boolean> {
	try {
		const probe = serve({ hostname: '127.0.0.1', port, fetch: () => new Response() })
		await probe.stop(true)

		return true
	} catch {
		return false
	}
}

/** Fails, naming them, when the stacks' ports are taken. */
export async function checkPorts(): Promise<void> {
	const ports = Object.values(STACKS).flatMap((stack) => [stack.public, stack.web])
	const free = await Promise.all(ports.map(async (port) => portFree(port)))
	const busy = ports.filter((_, index) => free[index] !== true)

	if (busy.length > 0) {
		throw new Error(`Port ${busy.join(', ')} in use; set CONTRACT_PORT_BASE.`)
	}
}

/** `SOUSVIDE_ACCESS`, `SOUSVIDE_REGISTRATION` and `SOUSVIDE_TRUST_PROXY` of a profile. */
function profileEnv(profile: Profile) {
	if (profile === 'invite') {
		return {
			SOUSVIDE_ACCESS: 'private',
			SOUSVIDE_REGISTRATION: 'invite',
			SOUSVIDE_TRUST_PROXY: '127.0.0.1',
		}
	}

	return { SOUSVIDE_ACCESS: profile, SOUSVIDE_REGISTRATION: 'open' }
}

function stackEnv({ name, dir, profile, features }: StackOptions) {
	return {
		...appEnv(dir),
		SOUSVIDE_PORT: String(STACKS[name].public),
		SOUSVIDE_WEB_PORT: String(STACKS[name].web),
		...profileEnv(profile),
		SOUSVIDE_PUBLIC_ORIGIN: ORIGIN,
		// Nothing leaves the machine: every upstream host is a refused connection
		SOUSVIDE_UPSTREAM_OVERRIDE: '*=http://127.0.0.1:9/',
		SOUSVIDE_ENGINE_FEATURES: features,
		SOUSVIDE_METRICS_TOKEN: METRICS_TOKEN,
	}
}

async function signinAnswers(url: string): Promise<boolean> {
	try {
		const response = await fetch(`${url}/signin`, { signal: AbortSignal.timeout(2000) })
		await response.arrayBuffer()

		return response.ok
	} catch {
		return false
	}
}

/** Starts the engine (with its Bun child) and waits until it serves `/signin`. */
export async function startStack(options: StackOptions): Promise<Running> {
	const log = join(options.dir, `${options.name}.log`)
	const fd = openSync(log, 'a')

	const child = spawn([options.engine], {
		cwd: APP_DIR,
		env: stackEnv(options),
		stdout: fd,
		stderr: fd,
	})

	closeSync(fd)

	const running = {
		name: options.name,
		process: child,
		log,
		url: `http://127.0.0.1:${STACKS[options.name].public}`,
	}

	for (let attempt = 0; attempt < 600; attempt += 1) {
		if (child.exitCode !== null) {
			throw new Error(`The ${options.name} stack exited with ${child.exitCode}; see ${log}`)
		}

		// oxlint-disable-next-line eslint/no-await-in-loop -- Polling until ready
		if (await signinAnswers(running.url)) {
			return running
		}

		// oxlint-disable-next-line eslint/no-await-in-loop -- As above
		await sleep(100)
	}

	throw new Error(`The ${options.name} stack was not ready within 60 seconds; see ${log}`)
}

export async function stopStack(running: Running): Promise<void> {
	if (running.process.exitCode !== null || running.process.signalCode !== null) {
		return
	}

	running.process.kill('SIGTERM')

	const timeout = setTimeout(() => {
		running.process.kill('SIGKILL')
	}, 20_000)

	await running.process.exited
	clearTimeout(timeout)
}

/**
 * How many `/api/` requests the stack's Bun process answered, from its own request metrics (which
 * leave out what the engine answered). Saves the metrics next to the stack's log.
 */
export async function bunApiRequests(running: Running, dir: string): Promise<number> {
	const response = await fetch(`http://127.0.0.1:${STACKS[running.name].web}/metrics`, {
		headers: { authorization: `Bearer ${METRICS_TOKEN}` },
		signal: AbortSignal.timeout(5000),
	})

	const text = await response.text()

	await write(join(dir, 'metrics.txt'), text)

	return text
		.split('\n')
		.filter(
			(line) => line.startsWith('sousvide_http_requests_total{') && line.includes('route="/api/'),
		)
		.reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(' ') + 1)), 0)
}
