/*
 * The import parsers, Bun's against the engine's (M3.f): every parser runs on each input of a
 * generated corpus (./corpus.ts: the shapes of the TS specs, odd and broken inputs, seeded mutations
 * of them, and large generated Takeout archives), and the results must be the same object, error
 * class and message included. The Rust side is `engine/src/api/areas/imports/diff.rs`.
 *
 *   bun bench/imports/differential.ts [--mutants 400] [--tz UTC,America/Los_Angeles,Asia/Kolkata,…]
 */
import { $, file, write } from 'bun'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

import type { Json } from '../contract/lib/script'
import { readOwnJson } from '../lib/json'
import { log } from '../lib/log'
import { canonical, difference, failed, outcome, readCanonical } from './compare'
import { bytesOf, corpus } from './corpus'

const { values } = parseArgs({
	options: {
		mutants: { type: 'string', default: '400' },
		tz: {
			type: 'string',
			default: 'UTC,America/Los_Angeles,Asia/Kolkata,Europe/Berlin,Australia/Lord_Howe',
		},
		keep: { type: 'boolean', default: false },
	},
})

/** The `Date.now()` both sides parse with (`NOW` in diff.rs). */
const NOW = 1_767_225_600_123

const REPOSITORY = join(import.meta.dir, '../..')

/** An input as written for the engine's test: `fileName` is also the name the parsers see. */
interface Input {
	fileName: string
	path: string
	bytes: Uint8Array
}

/** Bun's parsers. They import the app's database module, so they load once its path is set. */
async function loadParsers() {
	const { parseUpload } = await import('../../packages/app/src/features/import/server/file')

	const { parseExport } =
		await import('../../packages/app/src/features/import/server/formats/detect')

	const takeout = await import('../../packages/app/src/features/import/server/takeout')

	return { parseUpload, parseExport, takeout }
}

type Parsers = Awaited<ReturnType<typeof loadParsers>>

/** What every Bun parser makes of one input, as JSON. */
async function parse(parsers: Parsers, { fileName, path, bytes }: Input): Promise<Json> {
	const { parseUpload, parseExport, takeout } = parsers
	const content = new TextDecoder().decode(bytes)

	const outcomes = {
		upload: await outcome(async () => parseUpload(file(path))),
		export: await outcome(async () => parseExport(bytes, NOW)),
		subscriptions: await outcome(() => takeout.parseSubscriptions(content)),
		playlist: await outcome(() => takeout.parsePlaylist(fileName, content, NOW)),
		history: await outcome(async () => takeout.parseWatchHistory(file(path).stream())),
		dates: fileName.endsWith('.dates')
			? content.split('\n').map((line) => {
					const time = Date.parse(line)

					return Number.isNaN(time) ? null : time
				})
			: null,
	}

	return readCanonical(JSON.stringify(outcomes, canonical))
}

/** The first keys of the playlist rank cases: edge cases, then a chain of keys below `a0`. */
const FIRSTS: readonly (string | null)[] = [
	null,
	'a0',
	'a1V',
	'Zz',
	'Z0',
	'az',
	'b00',
	'zzzzzzzzzzzzzzzzzzzzzzzzzz',
	`A${'0'.repeat(26)}`,
	`A${'0'.repeat(25)}1`,
	`A${'0'.repeat(26)}V`,
	'a0 ',
	'a',
	'',
	'a00',
	'a0V0',
	'B0',
]

/**
 * The playlist ranks (`fractional-indexing`): keys above a first key, as an import adds them. Writes
 * the cases for the engine's test, and answers Bun's keys (or failure) for each.
 */
async function ranks(directory: string): Promise<Json[]> {
	const { generateNKeysBetween } =
		await import('../../packages/app/node_modules/fractional-indexing')

	const firsts = [...FIRSTS]
	let chain: string | null = 'a0'

	for (let step = 0; step < 300; step += 1) {
		const [key] = generateNKeysBetween(null, chain, 1 + (step % 7))
		chain = key ?? null
		firsts.push(chain)
	}

	const cases = firsts.flatMap((first) => [0, 1, 2, 5, 40].map((count) => ({ first, count })))

	await write(join(directory, 'ranks.cases'), JSON.stringify(cases))

	return cases.map(({ first, count }) => {
		try {
			return { keys: generateNKeysBetween(null, first, count) }
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) }
		}
	})
}

interface Run {
	directory: string
	inputs: Input[]
	/** Bun's ranks (see `ranks`). */
	ranks: Json[]
	parsers: Parsers
}

/** Removes the engine's answers, for the next zone's. */
async function clearRust(directory: string): Promise<void> {
	const removals: Promise<void>[] = []

	for (const name of await readdir(directory)) {
		if (name.endsWith('.rust.json')) {
			removals.push(rm(join(directory, name)))
		}
	}

	await Promise.all(removals)
}

/** Both sides on every input in one time zone; answers how many disagree. */
async function zone(
	tz: string,
	{ directory, inputs, ranks: bunRanks, parsers }: Run,
): Promise<number> {
	process.env.TZ = tz
	await rm(join(directory, 'rust'), { recursive: true, force: true })
	const results = new Map<string, Json>()

	for (const input of inputs) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- One input at a time, as the engine's test takes them
		results.set(input.fileName, await parse(parsers, input))
	}

	await $`cargo test --lib --locked -j4 imports::diff -- --ignored --quiet`
		.cwd(join(REPOSITORY, 'engine'))
		.env({ ...process.env, IMPORTS_DIFF_DIR: directory, TZ: tz })
		.quiet()

	let mismatches = 0
	const rustRanks = await readOwnJson<Json[]>(join(directory, 'ranks.rust.json'))
	const rankDifference = difference(failed(bunRanks), failed(rustRanks))

	if (rankDifference !== null) {
		mismatches += 1
		log(`[${tz}] ranks ${rankDifference}`)
	}

	const rust = await Promise.all(
		inputs.map(async ({ path }) => {
			const answer = await readOwnJson<Json>(path.replace(/\.in$/u, '.rust.json'))

			return readCanonical(JSON.stringify(answer, canonical))
		}),
	)

	for (const [index, { fileName }] of inputs.entries()) {
		const found = difference(results.get(fileName), rust[index])

		if (found !== null) {
			mismatches += 1
			log(`[${tz}] ${fileName} ${found}`)
		}
	}

	await clearRust(directory)

	return mismatches
}

async function main(): Promise<void> {
	const directory = await mkdtemp(join(tmpdir(), 'sousvide-imports-diff-'))
	process.env.SOUSVIDE_DATABASE_PATH = join(directory, 'app.db')
	Date.now = () => NOW
	// The app migrates its database on import, from a folder relative to its package.
	process.chdir(join(REPOSITORY, 'packages/app'))

	const parsers = await loadParsers()

	const cases = await corpus(Number(values.mutants))

	const inputs = cases.map(([name, bytes], index) => {
		const fileName = `${String(index).padStart(4, '0')} ${name}`

		return { fileName, path: join(directory, `${fileName}.in`), bytes: bytesOf(bytes) }
	})

	await Promise.all(inputs.map(async ({ path, bytes }) => write(path, bytes)))
	const run = { directory, inputs, ranks: await ranks(directory), parsers }
	const zones = values.tz.split(',')
	let mismatches = 0

	for (const tz of zones) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- One zone at a time: TZ is process-wide, and every engine run writes the same files
		mismatches += await zone(tz, run)
	}

	const compared = zones.length * (inputs.length + 1)
	log(
		`${inputs.length} inputs × ${zones.length} zones: ${compared} compared, ${mismatches} mismatches`,
	)

	if (values.keep) {
		log(`kept ${directory}`)
	} else {
		await rm(directory, { recursive: true, force: true })
	}

	process.exit(mismatches === 0 ? 0 : 1)
}

await main()
