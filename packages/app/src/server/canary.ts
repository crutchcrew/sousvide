import { $, write } from 'bun'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { type, type Type } from 'arktype'

import { canaryResponses } from './canary-response'
import { config } from './config'
import { collect, gauge } from './metrics'
import { CircuitOpenError, isUpstreamFailure, isYoutubeDegraded } from './upstream'
import { isChannelId, isVideoId } from './youtube'

export const SAMPLES = {
	// Stable prerecorded video id (no live discovery).
	video: 'DLOQOUWmRpI',
	// `packages/app/src/features/channel/server.spec.ts` (RSS parser examples).
	channel: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
	query: 'Linus Tech Tips',
} as const

type Status = 'ok' | 'shape' | 'unreachable'

interface CheckState {
	status: Status
	reason?: string
	since: string
}

export interface CanaryReport {
	lastRunAt: string | null
	checks: Record<string, CheckState>
	skipped?: boolean
}

let lastRunAt: string | null = null

const checks: Record<string, CheckState> = {}

let pending: Promise<CanaryReport> | null = null

const checkOk = gauge('canary_check_ok', 'Whether the latest canary check passed')

collect('canary', () => {
	for (const [check, state] of Object.entries(canaryStatus().checks)) {
		checkOk.set(state.status === 'ok' ? 1 : 0, { check })
	}
})

export function canaryStatus(): CanaryReport {
	return {
		lastRunAt,
		checks: Object.fromEntries(Object.entries(checks).map(([name, state]) => [name, { ...state }])),
	}
}

// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names
class CanaryShapeError extends Error {
	public name = 'CanaryShapeError'
}

/** Longest schema summary kept as a check's reason (it lands in the status bar and webhook). */
const MAX_REASON = 200

/** Validates a probe payload; a mismatch throws the shape error that `runCanary` reports as `shape`. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns
export function assertSchema(schema: (data: unknown) => unknown, value: unknown): void {
	const result = schema(value)

	if (!(result instanceof type.errors)) {
		return
	}

	const { summary } = result
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names
	throw new CanaryShapeError(
		summary.length > MAX_REASON ? `${summary.slice(0, MAX_REASON - 1)}…` : summary,
	)
}

function isPositive(value: number | null | undefined): value is number {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** Cross-item rule: at least one value in the list is a positive number. */
export function anyPositive(values: (number | null | undefined)[]): boolean {
	return values.some((v) => isPositive(v))
}

export const videoId = type('string')
	.narrow((id) => isVideoId(id))
	.describe('a YouTube video id')

export const channelId = type('string')
	.narrow((id) => isChannelId(id))
	.describe('a YouTube channel id')

export const nonEmpty = type('string')
	.narrow((text) => text.trim() !== '')
	.describe('a non-empty string')

export const positiveNumber = type('number').narrow(isPositive).describe('a positive number')

export const nonNegativeNumber = type('number')
	.narrow((value) => Number.isFinite(value) && value >= 0)
	.describe('a non-negative number')

function videoCardList(channel: Type) {
	return type({
		id: videoId,
		title: nonEmpty,
		type: 'string',
		views: nonNegativeNumber,
		duration: 'number | null',
		publishedAt: 'number | null',
		channel,
	})
		.array()
		.atLeastLength(3)
		.narrow((videos, ctx) => {
			const recorded = videos.filter((video) => video.type === 'video' || video.type === 'vod')

			return (
				(anyPositive(recorded.map((video) => video.duration)) ||
					// oxlint-disable-next-line typescript/no-unnecessary-condition
					ctx.mustBe('a list with a parsed duration on a recorded video')) &&
				(anyPositive(recorded.map((video) => video.publishedAt)) ||
					ctx.mustBe('a list with a parsed upload date on a recorded video'))
			)
		})
}

/** Cards from channel tabs, where the card's channel id may be unresolved. */
export const videoCards = videoCardList(type({ id: 'string | null' }))

/** Cards from search, where every card names a real channel. */
export const searchVideoCards = videoCardList(type({ id: channelId }))

export type Probe = () => Promise<void>

const probes = new Map<string, Probe>()

/** Features plug their parser probes in at load time; `bootstrap.ts` loads every probe owner. */
export function registerProbe(name: string, probe: Probe): void {
	invariant(!probes.has(name), () => `canary probe "${name}" is already registered`)
	probes.set(name, probe)
}

export function probeNames(): string[] {
	return [...probes.keys()]
}

async function run(): Promise<CanaryReport> {
	if (isYoutubeDegraded()) {
		return { ...canaryStatus(), skipped: true }
	}

	lastRunAt = new Date().toISOString()

	for (const [check, probe] of probes) {
		const raw: NonNullable<ReturnType<typeof canaryResponses.getStore>> = []
		let status: Status = 'ok'
		let reason: string | undefined

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await canaryResponses.run(raw, probe)
		} catch (error) {
			reason = error instanceof Error ? error.message : String(error)
			status =
				// oxlint-disable-next-line eslint/no-nested-ternary, anti-slop/no-shape-in-symbol-names
				error instanceof CanaryShapeError
					? 'shape'
					: // oxlint-disable-next-line unicorn/no-nested-ternary
						error instanceof CircuitOpenError ||
						  isUpstreamFailure(error) ||
						  (error instanceof Error && error.name === 'AbortError') ||
						  raw.some((response) => response.status >= 400)
						? 'unreachable'
						: 'shape'
		}

		const previous = checks[check]
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		const changed = previous?.status !== status
		checks[check] = {
			status,
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			...(reason && { reason }),
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			since: previous?.status === status ? previous.since : lastRunAt,
		}

		if (status !== 'shape') {
			continue
		}

		invariant.error(`[canary] ${check}: shape changed: ${reason}`)
		// No colons: Windows and some mounted volumes reject them in file names.
		const sample = `${lastRunAt.replaceAll(':', '-')}-${check}.json`

		try {
			const directory = join(config.dataDir, 'canary')
			// oxlint-disable-next-line eslint/no-await-in-loop
			await $`mkdir -p ${directory}`
			// oxlint-disable-next-line eslint/no-await-in-loop
			await write(join(directory, sample), JSON.stringify(raw, null, 2))
		} catch (error) {
			invariant.error(`[canary] ${check}: could not save sample:`, error)
		}

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (changed && config.canaryWebhookUrl) {
			try {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await fetch(config.canaryWebhookUrl, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ check, reason, at: lastRunAt, sample }),
					signal: AbortSignal.timeout(5000),
				})

				invariant(response.ok, () => `HTTP ${response.status}`)
			} catch (error) {
				invariant.error(`[canary] ${check}: webhook failed:`, error)
			}
		}
	}

	return canaryStatus()
}

// oxlint-disable-next-line typescript/promise-function-async
export function runCanary(): Promise<CanaryReport> {
	pending ??= run().finally(() => {
		pending = null
	})

	return pending
}
