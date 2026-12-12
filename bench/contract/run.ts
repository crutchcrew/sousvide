/*
 * Differential contract runs for the engine's API areas (engine/PLAN.md, M3). For each profile
 * (private and public access with open registration, and a private instance with invite-only
 * registration for the scripts that ask for it; `lib/script.ts`) it boots two stacks on copies of
 * one seeded database:
 *
 * - `ts`: the engine with every feature but the `api:*` ones, so Bun answers every API route;
 * - `engine`: the engine with every feature, so the areas' routes are the engine's own.
 *
 * It replays the areas' scripts (`scripts/<area>.ts`, listed in `scripts/index.ts`) against both, compares every response
 * (status, headers, decoded body), then stops both and compares the databases table by table.
 * Timestamps written during the run are normalised (`lib/text.ts`), and so are the scripts'
 * `volatile` values, the values a script captures per stack (`Step.capture`) and what its own
 * `normalise` rewrites; nothing else is.
 *
 * `bun bench/contract/run.ts [--area hidden] [--profile private|public|invite] [--engine <binary>]
 * [--without api:library]`: `--without` leaves a feature out of the engine stack, for an area run
 * in a partial configuration (a limit bucket another area shares then stays Bun's).
 */
import { env, file, sleep, write } from 'bun'
import { join, resolve } from 'node:path'
import { exit } from 'node:process'
import { parseArgs } from 'node:util'

import { APP_DIR, DATA_DIR, ENGINE_BIN } from '../lib/env'
import { log, warn } from '../lib/log'
import { compareAnswers, compareDatabases, type Mismatch } from './lib/compare'
import { prepare } from './lib/prepare'
import { send } from './lib/requests'
import { DEFAULT_PROFILES, isProfile, PROFILES, type Profile, type Script } from './lib/script'
import {
	bunApiRequests,
	checkPorts,
	engineFeatures,
	startStack,
	type StackName,
	stopStack,
} from './lib/stacks'
import { type Captured, normaliser, type Window } from './lib/text'
import { SCRIPTS } from './scripts'

const { values: options } = parseArgs({
	options: {
		area: { type: 'string', multiple: true },
		profile: { type: 'string', multiple: true },
		engine: { type: 'string', default: env.CONTRACT_ENGINE ?? ENGINE_BIN },
		without: { type: 'string', multiple: true },
	},
})

/** The scripts of `areas` (`hidden` for `api:hidden`), or all of them. */
function loadScripts(areas: string[] | undefined): Script[] {
	if (areas === undefined) {
		return [...SCRIPTS]
	}

	return areas.flatMap((area) => {
		const scripts = SCRIPTS.filter((one) => one.area === `api:${area}`)

		if (scripts.length === 0) {
			throw new Error(`No script for api:${area} in scripts/index.ts`)
		}

		return scripts
	})
}

/** The profiles `script` runs in. */
function scriptProfiles(script: Script): readonly Profile[] {
	return script.profiles ?? DEFAULT_PROFILES
}

interface ProfileReport {
	profile: Profile
	requests: number
	statuses: Record<string, number>
	/** `/api/` requests Bun itself answered, per stack (the rest of the engine stack's were the engine's). */
	bunAnswered: Record<StackName, number>
	mismatches: Mismatch[]
}

interface ProfileRun {
	profile: Profile
	scripts: Script[]
	features: string[]
	engine: string
}

async function runProfile({
	profile,
	scripts,
	features,
	engine,
}: ProfileRun): Promise<ProfileReport> {
	const { dirs, credentials } = await prepare(profile, scripts)

	const window: Window = {
		from: Date.now(),
		to: Number.POSITIVE_INFINITY,
		volatile: scripts.flatMap((script) => script.volatile ?? []),
	}

	const tsFeatures = features.filter((feature) => !feature.startsWith('api:')).join(',') || 'none'

	const stacks = await Promise.all([
		startStack({ name: 'ts', dir: dirs.ts, profile, features: tsFeatures, engine }),
		startStack({ name: 'engine', dir: dirs.engine, profile, features: features.join(','), engine }),
	])

	const [ts, engineStack] = stacks

	const rewrites = scripts.flatMap((script) =>
		script.normalise === undefined ? [] : [script.normalise],
	)

	const captured: Record<StackName, Captured> = { ts: new Map(), engine: new Map() }

	const normalisers = {
		ts: normaliser(rewrites, captured.ts, window),
		engine: normaliser(rewrites, captured.engine, window),
	}

	const mismatches: Mismatch[] = []
	const statuses: Record<string, number> = {}
	const bunAnswered = { ts: 0, engine: 0 }
	let requests = 0

	try {
		const steps = scripts
			.flatMap((script) => script.steps.map((step) => ({ step, script })))
			.filter(({ step, script }) => (step.profiles ?? scriptProfiles(script)).includes(profile))
			.map(({ step }) => step)

		for (const step of steps) {
			for (let round = 0; round < (step.repeat ?? 1); round += 1) {
				// One request at a time, Bun's first: both see the same sequence of writes
				// oxlint-disable-next-line eslint/no-await-in-loop -- Requests are ordered
				const left = await send({
					stack: ts,
					step,
					credentials,
					captured: captured.ts,
					normalise: normalisers.ts,
				})

				// oxlint-disable-next-line eslint/no-await-in-loop -- As above
				const right = await send({
					stack: engineStack,
					step,
					credentials,
					captured: captured.engine,
					normalise: normalisers.engine,
				})

				requests += 1
				statuses[left.status] = (statuses[left.status] ?? 0) + 1
				mismatches.push(...compareAnswers({ profile, step, ts: left, engine: right }))
				// Rows written by consecutive steps never share a millisecond
				// oxlint-disable-next-line eslint/no-await-in-loop -- As above
				await sleep(3)
			}
		}

		bunAnswered.ts = await bunApiRequests(ts, dirs.ts)
		bunAnswered.engine = await bunApiRequests(engineStack, dirs.engine)
	} finally {
		await Promise.all(stacks.map(async (stack) => stopStack(stack)))
	}

	window.to = Date.now()
	mismatches.push(...compareDatabases(profile, dirs, normalisers))

	// A stack that forwarded everything would match trivially
	if (bunAnswered.engine >= bunAnswered.ts) {
		mismatches.push({
			profile,
			step: '(coverage)',
			what: 'the engine answered none of the API requests: is the area in ENGINE_FEATURES?',
			ts: String(bunAnswered.ts),
			engine: String(bunAnswered.engine),
		})
	}

	return { profile, requests, statuses, bunAnswered, mismatches }
}

function report(entry: ProfileReport): void {
	const statuses = Object.entries(entry.statuses)
		.map(([status, count]) => `${count}×${status}`)
		.join(', ')

	log(
		`[contract] ${entry.profile}: ${entry.requests} requests (${statuses}); Bun answered ${entry.bunAnswered.ts} /api requests in the ts stack, ${entry.bunAnswered.engine} in the engine stack; ${entry.mismatches.length} mismatches`,
	)

	for (const mismatch of entry.mismatches) {
		warn(
			`  ✗ ${mismatch.step} — ${mismatch.what}\n    ts:     ${mismatch.ts}\n    engine: ${mismatch.engine}`,
		)
	}
}

async function main(): Promise<number> {
	const engine = resolve(options.engine)

	if (!(await file(join(APP_DIR, 'dist/server/entry.mjs')).exists())) {
		throw new Error('The app is not built. Run `bun run build:app` at the repository root first.')
	}

	if (!(await file(engine).exists())) {
		throw new Error(`No engine binary at ${engine}. Build it, or pass --engine.`)
	}

	await checkPorts()

	const scripts = loadScripts(options.area)
	const without = new Set(options.without)
	const allFeatures = await engineFeatures()
	const features = allFeatures.filter((feature) => !without.has(feature))
	const missing = scripts.filter((script) => !features.includes(script.area))

	if (missing.length > 0) {
		throw new Error(`Not in ENGINE_FEATURES: ${missing.map((script) => script.area).join(', ')}`)
	}

	const profiles = (options.profile ?? [...PROFILES]).filter((profile) => isProfile(profile))
	const reports: ProfileReport[] = []

	for (const profile of profiles) {
		const ofProfile = scripts.filter((script) => scriptProfiles(script).includes(profile))

		if (ofProfile.length === 0) {
			continue
		}

		log(
			`[contract] ${profile}: ${[...new Set(ofProfile.map((script) => script.area))].join(', ')}${without.size > 0 ? ` (without ${[...without].join(', ')})` : ''}`,
		)
		// oxlint-disable-next-line eslint/no-await-in-loop -- One profile at a time: the ports are shared
		const entry = await runProfile({ profile, scripts: ofProfile, features, engine })

		reports.push(entry)
		report(entry)
	}

	await write(join(DATA_DIR, 'contract-report.json'), JSON.stringify(reports, null, '\t'))

	return reports.every((entry) => entry.mismatches.length === 0) ? 0 : 1
}

exit(await main())
