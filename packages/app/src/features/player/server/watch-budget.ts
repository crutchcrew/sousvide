import { WATCH_PARTS, type WatchPart } from '../api'

/**
 * How long after its start the watch document still waits for SponsorBlock, DeArrow, Return YouTube
 * Dislike and the channel page. One that is in by the time everything else is always counts.
 * Measured on 2026-11-14 over 30 uncached lookups each: SponsorBlock p50 272 ms, p95 395 ms, max
 * 451 ms; RYD p50 18 ms, p95 142 ms, max 295 ms. 600 ms is the slowest answer seen plus a third,
 * and well under the 1.5 s each lookup allows itself before giving up. The channel page answered in
 * 223 to 586 ms in 17 of 18 cold loads and in 783 ms once, when it was the only thing the document
 * still waited for.
 */
export const WATCH_BUDGET_MS = 600

/** What a lookup that was not in by its deadline answers. */
export const MISSED = Symbol('missed')

export type Missed = typeof MISSED

/** The parts whose lookups a document may leave behind. A request for nothing else waits for them. */
const SLOW_PARTS = new Set<WatchPart>(['channel', 'counts', 'segments', 'dearrow'])

/** A promise that never settles: the deadline of a request that has nothing to hurry for. */
// oxlint-disable-next-line eslint/no-empty-function -- Never resolved on purpose.
const NEVER = new Promise<never>(() => {})

export interface Deadlines {
	/** `lookup`'s value if it is in before the budget runs out, else `MISSED`, with `part` noted as missed. */
	budgeted: <Value>(part: WatchPart, lookup: Promise<Value>) => Promise<Value | Missed>
	/** `lookup`'s value if it is already in, else `MISSED`, with `part` noted as missed. */
	ready: <Value>(part: WatchPart, lookup: Promise<Value>) => Promise<Value | Missed>
	/** The parts a lookup was missed for, in the document's order. */
	missed: () => WatchPart[]
	/** Stops the timers; call when the document is done. */
	clear: () => void
}

/**
 * The deadlines of one document, to call once everything else is in. The slow lookups get what is
 * left of `budgetMs` since `started`; `ready` gives none. Both deadlines are timers, so a lookup
 * that is already in (a cache hit) always beats them. When only slow parts were asked for there is
 * nothing to hurry for, and neither deadline ever passes.
 */
export function createDeadlines(
	asked: readonly WatchPart[],
	{ budgetMs, started }: { budgetMs: number; started: number },
): Deadlines {
	const patient = asked.every((part) => SLOW_PARTS.has(part))
	const timers: ReturnType<typeof setTimeout>[] = []
	const missed = new Set<WatchPart>()

	async function within<Value>(
		part: WatchPart,
		lookup: Promise<Value>,
		ms: number,
	): Promise<Value | Missed> {
		const deadline = patient
			? NEVER
			: new Promise<Missed>((resolve) => {
					timers.push(setTimeout(resolve, Math.max(0, ms), MISSED))
				})

		const first = await Promise.race([lookup, deadline])

		if (first === MISSED) {
			missed.add(part)
		}

		return first
	}

	return {
		budgeted: async (part, lookup) => {
			const value = await within(part, lookup, budgetMs - (performance.now() - started))

			return value
		},
		ready: async (part, lookup) => {
			const value = await within(part, lookup, 0)

			return value
		},
		missed: () => WATCH_PARTS.filter((part) => missed.has(part)),
		clear: () => {
			for (const timer of timers) {
				clearTimeout(timer)
			}
		},
	}
}
