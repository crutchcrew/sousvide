import {
	createRateLimiter,
	LIMITS,
	tooManyRequests,
} from '../../../../packages/app/src/server/limits'
import { START, GENERATED_BY, writeFixture } from './common'
import { gateSequence } from './limits-gate'

interface Rule {
	capacity: number
	refillPerSec: number
}

const RULES = {
	burst: { capacity: 3, refillPerSec: 1 },
	slow: { capacity: 3, refillPerSec: 1 / 120 },
	single: { capacity: 1, refillPerSec: 1 / 60 },
	fractional: { capacity: 2.5, refillPerSec: 0.3 },
} as const satisfies Record<string, Rule>

type RuleName = keyof typeof RULES

const RULE_NAMES: readonly RuleName[] = ['burst', 'slow', 'single', 'fractional']

interface Take {
	key: string
	rule: RuleName
	group: string
	/** Milliseconds since START. */
	at: number
}

interface Scenario {
	name: string
	maxBuckets?: number
	maxBucketsPerGroup?: number
	takes: Take[]
}

/** A small deterministic generator, so the fuzzed sequence is the same on every run. */
function lcg(seed: number): () => number {
	let state = seed

	return () => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648

		return state / 2_147_483_648
	}
}

interface Fuzz {
	name: string
	seed: number
	maxBuckets: number
	maxBucketsPerGroup: number
	/**
	 * Gives every key one group, as the app's keys (which embed the subject the group comes from)
	 * do; the engine's sharded limiter relies on that.
	 */
	groupsFollowKeys?: boolean
}

function fuzzed({
	name,
	seed,
	maxBuckets,
	maxBucketsPerGroup,
	groupsFollowKeys = false,
}: Fuzz): Scenario {
	const random = lcg(seed)
	const takes: Take[] = []
	let at = 0

	for (let index = 0; index < 600; index += 1) {
		const roll = random()

		// Mostly bursts inside a second, sometimes a pause past the one-minute sweep.
		at += roll < 0.05 ? 61_000 + Math.floor(random() * 120_000) : Math.floor(random() * 700)

		const key = Math.floor(random() * 14)
		const rule = RULE_NAMES[Math.floor(random() * RULE_NAMES.length)] ?? 'burst'
		const group = Math.floor(random() * 3)

		takes.push({ key: `k${key}`, rule, group: `g${groupsFollowKeys ? key % 3 : group}`, at })
	}

	return { name, maxBuckets, maxBucketsPerGroup, takes }
}

function repeat(count: number, take: Omit<Take, 'key'> & { key?: string }, keyed = false): Take[] {
	return Array.from({ length: count }, (_, index) => ({
		...take,
		key: keyed ? `k${index}` : (take.key ?? 'a'),
	}))
}

const SCENARIOS: Scenario[] = [
	{
		name: 'burst then retry-after',
		takes: repeat(4, { rule: 'burst', group: 'g', at: 0 }),
	},
	{
		name: 'refills over time and never above capacity',
		takes: [
			...repeat(3, { rule: 'burst', group: 'g', at: 0 }),
			...repeat(2, { rule: 'burst', group: 'g', at: 1000 }),
			...repeat(4, { rule: 'burst', group: 'g', at: 61_000 }),
		],
	},
	{
		name: 'rounds retry-after up for slow refills',
		takes: repeat(3, { rule: 'single', group: 'g', at: 0 }),
	},
	{
		name: 'group bucket cap',
		maxBuckets: 10,
		maxBucketsPerGroup: 2,
		takes: [
			{ key: 'a', rule: 'burst', group: 'full', at: 0 },
			{ key: 'b', rule: 'burst', group: 'full', at: 0 },
			{ key: 'c', rule: 'burst', group: 'full', at: 0 },
			{ key: 'd', rule: 'burst', group: 'other', at: 0 },
			{ key: 'a', rule: 'burst', group: 'full', at: 0 },
		],
	},
	{
		name: 'sweeping frees group capacity',
		maxBuckets: 10,
		maxBucketsPerGroup: 2,
		takes: [
			{ key: 'idle', rule: 'burst', group: 'group', at: 0 },
			{ key: 'active', rule: 'slow', group: 'group', at: 0 },
			{ key: 'new', rule: 'burst', group: 'group', at: 0 },
			{ key: 'new', rule: 'burst', group: 'group', at: 1000 },
			{ key: 'overflow', rule: 'burst', group: 'group', at: 1000 },
			{ key: 'fresh', rule: 'slow', group: 'group', at: 240_000 },
			{ key: 'fresh2', rule: 'slow', group: 'group', at: 240_000 },
			{ key: 'fresh3', rule: 'slow', group: 'group', at: 240_000 },
		],
	},
	{
		name: 'bucket cap fails closed',
		maxBuckets: 100,
		takes: [
			...repeat(150, { rule: 'burst', group: 'g', at: 0 }, true),
			{ key: 'k0', rule: 'burst', group: 'g', at: 0 },
			{ key: 'new', rule: 'burst', group: 'g', at: 500 },
			{ key: 'new', rule: 'burst', group: 'g', at: 3000 },
		],
	},
	{
		name: 'clock going backwards',
		takes: [
			...repeat(3, { rule: 'burst', group: 'g', at: 5000 }),
			{ key: 'a', rule: 'burst', group: 'g', at: 1000 },
			{ key: 'a', rule: 'burst', group: 'g', at: 6500 },
		],
	},
	fuzzed({ name: 'fuzzed, default caps', seed: 7, maxBuckets: 50_000, maxBucketsPerGroup: 1000 }),
	fuzzed({ name: 'fuzzed, tight caps', seed: 11, maxBuckets: 8, maxBucketsPerGroup: 3 }),
	fuzzed({ name: 'fuzzed, tighter caps', seed: 23, maxBuckets: 5, maxBucketsPerGroup: 2 }),
	fuzzed({
		name: 'fuzzed, groups follow keys',
		seed: 31,
		maxBuckets: 50_000,
		maxBucketsPerGroup: 1000,
		groupsFollowKeys: true,
	}),
]

/** The limiter, the limits table, the 429 response and the anonymous budget, the proxy gate and quota. */
export async function limitFixtures(): Promise<void> {
	const scenarios = SCENARIOS.map(({ name, maxBuckets, maxBucketsPerGroup, takes }) => {
		let now = START
		const limiter = createRateLimiter(() => now, maxBuckets, maxBucketsPerGroup)

		return {
			name,
			maxBuckets: maxBuckets ?? null,
			maxBucketsPerGroup: maxBucketsPerGroup ?? null,
			takes: takes.map(({ key, rule, group, at }) => {
				now = START + at

				const result = limiter.take(key, RULES[rule], group)

				return { key, rule, group, at, result, size: limiter.size }
			}),
		}
	})

	const responses = []

	for (const retryAfter of [1, 5, 60, 86_400]) {
		const response = tooManyRequests(retryAfter)

		responses.push({
			retryAfter,
			status: response.status,
			headers: Object.fromEntries(response.headers),
			// oxlint-disable-next-line eslint/no-await-in-loop -- four small bodies
			body: await response.text(),
		})
	}

	await writeFixture(
		'limits',
		JSON.stringify(
			{
				generatedBy: GENERATED_BY,
				rules: RULES,
				limits: LIMITS,
				scenarios,
				responses,
				gate: gateSequence(),
			},
			null,
			'\t',
		),
	)
}
