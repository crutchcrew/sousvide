import { $, file, write } from 'bun'
import { readdir } from 'node:fs/promises'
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

const checks = new Map<string, CheckState>()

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
		checks: Object.fromEntries([...checks].map(([name, state]) => [name, { ...state }])),
	}
}

// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names
class CanaryShapeError extends Error {
	public name = 'CanaryShapeError'
}

/** Longest schema summary kept as a check's reason (it lands in the status bar and webhook). */
const MAX_REASON = 200

/** Validates a probe payload; a mismatch throws the shape error that `runCanary` reports as `shape`. */
export function assertSchema<Schema extends Type>(
	schema: Schema,
	value: unknown,
): asserts value is Schema['inferIn'] {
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

			if (!anyPositive(recorded.map((video) => video.duration))) {
				return ctx.mustBe('a list with a parsed duration on a recorded video')
			}

			if (!anyPositive(recorded.map((video) => video.publishedAt))) {
				return ctx.mustBe('a list with a parsed upload date on a recorded video')
			}

			return true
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

async function saveSample(
	check: string,
	sample: string,
	raw: NonNullable<ReturnType<typeof canaryResponses.getStore>>,
): Promise<void> {
	const directory = join(config.dataDir, 'canary')
	await $`mkdir -p ${directory}`
	await write(join(directory, sample), JSON.stringify(raw, null, 2))

	const entries = await readdir(directory, { withFileTypes: true })

	const samples = entries
		.flatMap((entry) => {
			const match = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-(?<check>.+)\.json$/u.exec(
				entry.name,
			)

			return entry.isFile() && match?.[0] === entry.name && match.groups?.check === check
				? [entry.name]
				: []
		})
		.toSorted()
		.toReversed()

	await Promise.all(
		samples.slice(5).map(async (name) => {
			try {
				await file(join(directory, name)).delete()
			} catch (error) {
				invariant.error(`[canary] ${check}: could not delete sample ${name}:`, error)
			}
		}),
	)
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
			reason = error instanceof Error ? error.message : 'The probe threw a non-Error value'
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

		const previous = checks.get(check)
		const changed = previous?.status !== status
		checks.set(check, {
			status,
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			...(reason && { reason }),
			since: previous?.status === status ? previous.since : lastRunAt,
		})

		if (status !== 'shape') {
			continue
		}

		invariant.error(`[canary] ${check}: shape changed: ${reason}`)

		if (!changed) {
			continue
		}

		// No colons: Windows and some mounted volumes reject them in file names.
		const sample = `${lastRunAt.replaceAll(':', '-')}-${check}.json`

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each check saves its sample before sending the webhook.
			await saveSample(check, sample, raw)
		} catch (error) {
			invariant.error(`[canary] ${check}: could not save sample:`, error)
		}

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (config.canaryWebhookUrl) {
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
