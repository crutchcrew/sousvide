import { argv, env, file, spawnSync, write } from 'bun'
import { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import { latestUpstream } from './lib/fetch.ts'
import { PUBLISHED_NAME } from './lib/published.ts'

// `npm view --json` prints a bare string when only one version is published
const Versions = v.union([v.string(), v.array(v.string())])

/** The versions already on npm; `null` when npm couldn't be read. */
function published(): string[] | null {
	const proc = spawnSync(['npm', 'view', PUBLISHED_NAME, 'versions', '--json'], {
		stdout: 'pipe',
		stderr: 'pipe',
	})

	const out = proc.stdout.toString().trim()
	const err = proc.stderr.toString()

	if (proc.exitCode === 0) {
		if (out === '') {
			return []
		}

		const parsed = v.parse(Versions, JSON.parse(out))

		return Array.isArray(parsed) ? parsed : [parsed]
	}

	// The package is public, so a 404 means nothing is published yet
	if (/E404|404 Not Found/u.test(err + out)) {
		return []
	}

	invariant.error(`Could not read ${PUBLISHED_NAME} from npm:`)
	invariant.error(err.trim() || out)

	return null
}

// An empty argument, as CI passes for a blank input, means the latest upstream version too
const requested = argv.at(2) ?? ''

const version = requested === '' ? await latestUpstream() : requested

if (!/^\d+\.\d+\.\d+(?:-r\d+)?$/u.test(version)) {
	throw new Error(`bad version: ${version}`)
}

const versions = published()

if (versions === null) {
	invariant.error('Published versions unknown; reporting needed=unknown.')
}

const needed = versions === null ? 'unknown' : String(!versions.includes(version))

const lines = `version=${version}\nneeded=${needed}\n`

invariant.log(lines.trim())

const { GITHUB_ACTIONS, GITHUB_OUTPUT } = env

if (GITHUB_OUTPUT !== undefined && GITHUB_OUTPUT !== '') {
	const output = file(GITHUB_OUTPUT)
	await write(GITHUB_OUTPUT, ((await output.exists()) ? await output.text() : '') + lines)
}

// In CI, fail rather than silently skip a publish
if (needed === 'unknown' && GITHUB_ACTIONS !== undefined && GITHUB_ACTIONS !== '') {
	exit(1)
}
