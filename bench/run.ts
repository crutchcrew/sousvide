/*
 * Runs the benchmark scenarios against one stack and writes bench/results/<label>.json, plus
 * bench/results/<label>.md comparing it with a reference result when given `--compare`.
 *
 *   bun bench/run.ts --stack ts|engine [--scenarios pages,api-json,media,images,maintenance]
 *                    [--label <name>] [--runs 3] [--compare <reference.json>] [--quick] [--keep]
 *                    [--cases <name>,…]
 *
 * Builds nothing: bench/README.md lists the prerequisites.
 */
import { $, spawn, write } from 'bun'
import { join } from 'node:path'
import { exit } from 'node:process'
import { parseArgs } from 'node:util'

import { type Context, MEDIA_BYTES } from './lib/case'
import { compareResults } from './lib/compare'
import { prepareDataDir } from './lib/database'
import { APP_DIR, appEnv, BASE_URL, BENCH_DIR, PORTS, RESULTS_DIR, ROOT } from './lib/env'
import { readOwnJson, responseJson } from './lib/json'
import { log, warn } from './lib/log'
import { type Measurement, measureCase, type Processes } from './lib/measure'
import type { Minted } from './lib/mint'
import type { MockStats } from './lib/mock-upstream'
import { type BenchResult, gitInfo, machineInfo } from './lib/result'
import { isScenarioName, quickCase, SCENARIOS, type ScenarioName } from './lib/scenarios'
import { isStackName, preflight, signIn, type StackName, startMock, startStack } from './lib/stack'

/** Re-sign in before the 10-minute access token runs out. */
const COOKIE_MAX_AGE_MS = 8 * 60_000

interface Options {
	stack: StackName
	scenarios: ScenarioName[]
	label: string
	runs: number
	quick: boolean
	keep: boolean
	compare: string | null
	/** Only the cases whose name contains one of these; every case when empty. */
	cases: string[]
}

function parseOptions(): Options {
	const { values } = parseArgs({
		options: {
			stack: { type: 'string', default: 'ts' },
			scenarios: { type: 'string', default: Object.keys(SCENARIOS).join(',') },
			label: { type: 'string' },
			runs: { type: 'string', default: '3' },
			quick: { type: 'boolean', default: false },
			keep: { type: 'boolean', default: false },
			compare: { type: 'string' },
			cases: { type: 'string', default: '' },
		},
	})

	if (!isStackName(values.stack)) {
		throw new Error('--stack must be ts or engine')
	}

	const names = values.scenarios
		.split(',')
		.map((name) => name.trim())
		.filter(Boolean)

	const scenarios = names.filter((name) => isScenarioName(name))

	if (scenarios.length !== names.length) {
		throw new Error(`--scenarios takes a comma list of: ${Object.keys(SCENARIOS).join(', ')}`)
	}

	const runs = Number(values.runs)

	if (!Number.isInteger(runs) || runs < 1) {
		throw new Error('--runs must be a positive integer')
	}

	return {
		stack: values.stack,
		scenarios,
		label: values.label ?? `${values.stack}-${new Date().toISOString().replaceAll(/[:.]/gu, '-')}`,
		runs,
		quick: values.quick,
		keep: values.keep,
		compare: values.compare ?? null,
		cases: values.cases
			.split(',')
			.map((name) => name.trim())
			.filter(Boolean),
	}
}

async function mintVia(dataDir: string, first: number, count: number): Promise<Minted> {
	const out = join(dataDir, `mint-${first}.json`)

	const child = spawn(
		[
			'bun',
			join(BENCH_DIR, 'lib/mint.ts'),
			String(first),
			String(count),
			BASE_URL,
			String(MEDIA_BYTES),
			out,
		],
		{ cwd: APP_DIR, env: { ...appEnv(dataDir) }, stdout: 'ignore', stderr: 'inherit' },
	)

	if ((await child.exited) !== 0) {
		throw new Error('Minting sessions failed')
	}

	const minted = await readOwnJson<Minted>(out)

	return minted
}

/** The first seeded user's cookie, signed in again before its access token expires. */
function cookieSource(): () => Promise<string> {
	let current: { cookie: string; at: number } | null = null

	return async () => {
		if (current === null || Date.now() - current.at > COOKIE_MAX_AGE_MS) {
			current = { cookie: await signIn(), at: Date.now() }
		}

		return current.cookie
	}
}

async function runCases(
	options: Options,
	{ dataDir, processes }: { dataDir: string; processes: Processes },
): Promise<BenchResult['cases']> {
	const cases: BenchResult['cases'] = {}

	const ctx: Context = {
		baseURL: BASE_URL,
		cookie: cookieSource(),
		mint: async (first, count) => {
			const minted = await mintVia(dataDir, first, count)

			return minted
		},
		databasePath: join(dataDir, 'sousvide.db'),
	}

	// Fail now, with the sign-in's own message, rather than in the first case.
	await ctx.cookie()

	const measurement: Measurement = { ctx, processes, scratch: join(dataDir, 'scratch') }

	for (const scenario of options.scenarios) {
		const chosen = SCENARIOS[scenario].filter(
			(entry) =>
				options.cases.length === 0 || options.cases.some((name) => entry.name.includes(name)),
		)

		for (const original of chosen) {
			const entry = options.quick ? quickCase(original) : original
			log(`[bench] ${entry.name}: ${entry.description}`)
			// oxlint-disable-next-line eslint/no-await-in-loop -- Cases run one after another
			cases[entry.name] = await measureCase(entry, measurement, options.runs)
		}
	}

	return cases
}

/** Fails fast: a missing build or binary, a busy port, or an unreadable `--compare` file. */
async function checkInputs(options: Options): Promise<BenchResult | null> {
	try {
		await preflight(options.stack)

		return options.compare === null ? null : await readOwnJson<BenchResult>(options.compare)
	} catch (error) {
		warn(`[bench] ${error instanceof Error ? error.message : String(error)}`)

		return exit(1)
	}
}

/** Writes `<label>.json`, and `<label>.md` against the reference if any; returns the JSON's path. */
async function writeOutputs(result: BenchResult, reference: BenchResult | null): Promise<string> {
	const out = join(RESULTS_DIR, `${result.label}.json`)
	await write(out, `${JSON.stringify(result, null, '\t')}\n`)

	const outputs = [out]

	if (reference !== null) {
		const diff = compareResults(reference, result)
		const markdown = join(RESULTS_DIR, `${result.label}.md`)
		await write(markdown, `${diff}\n`)
		outputs.push(markdown)
		log(diff)
	}

	// Format the outputs as the repository's check expects, so they can be committed as written.
	await $`bun --bun ${join(ROOT, 'node_modules/.bin/vp')} fmt ${outputs}`.quiet()

	return out
}

async function main(): Promise<void> {
	const options = parseOptions()

	const reference = await checkInputs(options)

	const startedAt = new Date()
	const dataDir = await prepareDataDir(options.label)
	const scratch = join(dataDir, 'scratch')
	await $`mkdir -p ${scratch}`

	log(
		`[bench] ${options.stack} stack, label ${options.label}, scenarios ${options.scenarios.join(',')}, ${options.runs} runs${options.quick ? ' (quick)' : ''}`,
	)

	const mock = await startMock(dataDir, MEDIA_BYTES)
	let server: Awaited<ReturnType<typeof startStack>> | null = null

	const result: BenchResult = {
		schema: 1,
		label: options.label,
		stack: options.stack,
		createdAt: startedAt.toISOString(),
		quick: options.quick,
		runs: options.runs,
		git: await gitInfo(),
		machine: machineInfo(),
		cases: {},
		mockOther: {},
	}

	try {
		server = await startStack(options.stack, dataDir)

		result.cases = await runCases(options, {
			dataDir,
			processes: { server: server.process.pid, mock: mock.process.pid },
		})

		const response = await fetch(`http://127.0.0.1:${PORTS.mock}/__mock`)
		const stats = await responseJson<MockStats>(response)
		result.mockOther = stats.other
	} finally {
		await server?.stop()
		await mock.stop()
	}

	const out = await writeOutputs(result, reference)

	const seconds = Math.round((Date.now() - startedAt.getTime()) / 1000)
	log(`[bench] wrote ${out} in ${seconds} s; logs in ${dataDir}`)

	if (!options.keep) {
		// Keep the logs; drop the database, its backups and the image cache (hundreds of MB).
		const heavy = ['sousvide.db', 'sousvide.db-wal', 'sousvide.db-shm', 'backups', 'image-cache']
		await $`rm -rf ${heavy.map((name) => join(dataDir, name))} ${scratch}`
	}
}

await main()
