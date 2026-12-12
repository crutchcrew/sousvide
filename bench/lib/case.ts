/* What a benchmark case is, and what the runner hands it. */
import type { LoadResult, LoadSpec } from './load'
import type { Minted } from './mint'
import type { Numbers } from './stats'

export const MIB = 1024 * 1024

/** The googlevideo "file" the mock serves; media requests read ranges of it. */
export const MEDIA_BYTES = 64 * MIB

export interface Context {
	baseURL: string
	/** The first seeded user's cookies, from the real sign-in. */
	cookie: () => Promise<string>
	/** Sessions and signed media URLs for seeded users `first`…`first + count - 1`. */
	mint: (first: number, count: number) => Promise<Minted>
	databasePath: string
}

export interface RunHooks {
	/** A fresh `{n}` range for this run. */
	counterStart?: number
	/** Called as the measured window starts, alongside the load; resolves with extra metrics. */
	during?: () => Promise<Numbers>
	/** Extra metrics from the raw samples, given what `during` returned. */
	analyze?: (load: LoadResult, during: Numbers) => Numbers
}

export type CaseLoad = Omit<LoadSpec, 'baseURL' | 'durationMs' | 'connections'>

export interface Case {
	name: string
	description: string
	connections: number
	/** `mock` sends the load straight to the mock upstream: the harness's own ceiling. */
	target?: 'stack' | 'mock'
	/** Client processes the connections are split across (default 1). */
	clientProcesses?: number
	warmupMs: number
	durationMs: number
	/** Builds the load once per case, before the warm-up. */
	setup: (ctx: Context) => Promise<CaseLoad>
	/** Before each measured run (`run` counts from 0). */
	run?: (ctx: Context, run: number) => RunHooks
}
