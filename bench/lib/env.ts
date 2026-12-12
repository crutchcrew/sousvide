/* Paths, ports, credentials and the environment both stacks run with. */
import { env } from 'bun'
import { join } from 'node:path'

export const ROOT = new URL('../../', import.meta.url).pathname

export const BENCH_DIR = join(ROOT, 'bench')

export const APP_DIR = join(ROOT, 'packages/app')

/** Seeded databases and per-run data directories (gitignored). */
export const DATA_DIR = join(BENCH_DIR, '.data')

/** Generated fixtures (gitignored). */
export const CACHE_DIR = join(BENCH_DIR, '.cache')

export const RESULTS_DIR = join(BENCH_DIR, 'results')

export const ENGINE_BIN = join(ROOT, 'engine/target/release/sousvide-engine')

/**
 * The first of the harness's TCP ports: 18100 (range 18100–18199), or `BENCH_PORT_BASE` to run beside
 * another harness on the same machine.
 */
function portBase(): number {
	const base = Number(env.BENCH_PORT_BASE ?? '18100')

	if (!Number.isInteger(base) || base < 1024 || base > 65_000) {
		throw new Error(
			`BENCH_PORT_BASE must be a port between 1024 and 65000, not ${env.BENCH_PORT_BASE}`,
		)
	}

	return base
}

const PORT_BASE = portBase()

/** The mock upstream's port: `BENCH_PORT_BASE` + 50, or `BENCH_MOCK_PORT` to keep it inside a narrower range. */
function mockPort(): number {
	const port = Number(env.BENCH_MOCK_PORT ?? String(PORT_BASE + 50))

	if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
		throw new Error(`BENCH_MOCK_PORT must be a port, not ${env.BENCH_MOCK_PORT}`)
	}

	return port
}

/** The harness's TCP ports. Clients always talk to `public`. */
export const PORTS = {
	/** The stack's only public listener: Bun for `ts`, the engine for `engine`. */
	public: PORT_BASE,
	/** The Bun child behind the engine (SOUSVIDE_WEB_PORT). */
	web: PORT_BASE + 1,
	/** `BENCH_MOCK_PORT` keeps it inside a narrower range than the 51 ports the default spans. */
	mock: mockPort(),
} as const

export const BASE_URL = `http://127.0.0.1:${PORTS.public}`

/** Fixed, so the setup step and the server sign and verify with the same keys. Bench use only. */
export const AUTH_SECRET = 'sousvide-bench-only-auth-secret-0123456789abcdef'

/** The first seeded user (packages/app/perf/seed.ts): its subscriptions, history and playlists. */
export const PERF_USER = {
	id: 'perf000000000000',
	username: 'perf_user_0',
	password: 'perf-password-123',
}

export const SEEDED_VIDEO_ID = 'perf0000000'

export function seededUserId(index: number): string {
	return `perf${String(index).padStart(12, '0')}`
}

/** The googlevideo host the media scenarios ask for; any `*.googlevideo.com` host maps to the mock. */
export const MEDIA_HOST = 'rr1---sn-bench0.googlevideo.com'

/** A googlevideo-shaped media URL; the mock serves `clen` bytes for it. */
export function mediaQuery(
	mediaBytes: number,
	now = Math.floor(Date.now() / 1000),
): URLSearchParams {
	return new URLSearchParams({
		expire: String(now + 6 * 3600),
		ei: 'benchEI',
		ip: '127.0.0.1',
		id: 'o-bench0000000000000000000000000000000000000',
		itag: '137',
		source: 'youtube',
		requiressl: 'yes',
		mime: 'video/mp4',
		clen: String(mediaBytes),
		dur: '600.000',
		lmt: '1700000000000000',
		sig: 'bench-signature',
	})
}

/**
 * SOUSVIDE_UPSTREAM_OVERRIDE for the mock: each host family under its own path prefix, and every
 * other host (InnerTube, BotGuard, Return YouTube Dislike, SponsorBlock, AiSList) to a fast 404, so a
 * run never reaches the internet.
 */
export function upstreamOverride(mock = `http://127.0.0.1:${PORTS.mock}`): string {
	return [
		`*.googlevideo.com=${mock}/googlevideo`,
		`*.ytimg.com=${mock}/ytimg`,
		`yt3.ggpht.com=${mock}/ggpht`,
		`yt3.googleusercontent.com=${mock}/ggpht`,
		`*=${mock}/other`,
	].join(',')
}

/** What the harness sets for the app; nothing else from the caller's environment leaks in. */
export interface AppEnvironment {
	PATH: string
	HOME: string
	TMPDIR: string
	NODE_ENV: 'production'
	SOUSVIDE_BENCH: '1'
	SOUSVIDE_UPSTREAM_OVERRIDE: string
	SOUSVIDE_DATABASE_PATH: string
	SOUSVIDE_DATA_DIR: string
	SOUSVIDE_AUTH_SECRETS: string
	SOUSVIDE_HOST: string
	SOUSVIDE_PORT: string
	SOUSVIDE_ACCESS: 'public'
	SOUSVIDE_REGISTRATION: 'open'
	SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
	SOUSVIDE_ENABLE_AISLIST: 'off'
	/** The engine stack only: the Bun child's internal port. */
	SOUSVIDE_WEB_PORT?: string
}

/** The app's environment, the same for both stacks (the engine passes it on to its Bun child). */
export function appEnv(dataDir: string): AppEnvironment {
	return {
		PATH: env.PATH ?? '',
		HOME: env.HOME ?? '',
		TMPDIR: env.TMPDIR ?? '/tmp',
		NODE_ENV: 'production',
		SOUSVIDE_BENCH: '1',
		SOUSVIDE_UPSTREAM_OVERRIDE: upstreamOverride(),
		SOUSVIDE_DATABASE_PATH: join(dataDir, 'sousvide.db'),
		SOUSVIDE_DATA_DIR: dataDir,
		SOUSVIDE_AUTH_SECRETS: AUTH_SECRET,
		SOUSVIDE_HOST: '127.0.0.1',
		SOUSVIDE_PORT: String(PORTS.public),
		SOUSVIDE_ACCESS: 'public',
		SOUSVIDE_REGISTRATION: 'open',
		SOUSVIDE_ENABLE_INVIDIOUS_API: 'on',
		// Its first sync runs two minutes after boot; it would only hit the mock's 404.
		SOUSVIDE_ENABLE_AISLIST: 'off',
	}
}

export interface Launch {
	cmd: string[]
	cwd: string
	env: AppEnvironment
}

export function tsLaunch(dataDir: string): Launch {
	return { cmd: ['bun', 'src/start.ts'], cwd: APP_DIR, env: appEnv(dataDir) }
}

/**
 * How `--stack engine` starts the engine. The engine is the public listener on SOUSVIDE_PORT and
 * spawns `bun src/start.ts` itself on SOUSVIDE_WEB_PORT (engine/PLAN.md). Adjust here when the
 * engine's own settings change; everything else in the harness is stack-agnostic.
 */
export function engineLaunch(dataDir: string): Launch {
	return {
		cmd: [ENGINE_BIN],
		cwd: APP_DIR,
		env: {
			...appEnv(dataDir),
			SOUSVIDE_WEB_PORT: String(PORTS.web),
		},
	}
}
