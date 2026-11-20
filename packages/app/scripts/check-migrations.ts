/*
 * Fails when a migration that shipped in the latest release tag was changed, renamed or removed.
 * Instances apply migrations by folder, so a shipped one must never change: add a new one instead.
 */

import { $ } from 'bun'
import { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'

const cwd = new URL('../', import.meta.url).pathname

const RELEASE_TAG = /^v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$/u

function versionOf(tag: string): number[] {
	const version = RELEASE_TAG.exec(tag)?.groups

	return version === undefined ? [] : [version.major, version.minor, version.patch].map(Number)
}

function compareTags(a: string, b: string): number {
	const left = versionOf(a)
	const right = versionOf(b)
	const index = left.findIndex((part, position) => part !== right[position])

	return index === -1 ? 0 : (left[index] ?? 0) - (right[index] ?? 0)
}

const tags = await $`git tag -l 'v*'`.cwd(cwd).quiet().nothrow()

const latest = tags
	.text()
	.split('\n')
	.filter((tag) => RELEASE_TAG.test(tag))
	.toSorted(compareTags)
	.at(-1)

if (tags.exitCode !== 0 || latest === undefined) {
	invariant.log('No release tag yet; every migration may still change.')
	exit(0)
}

const diff = await $`git diff --relative --no-renames --name-status ${latest} -- src/db/migrations`
	.cwd(cwd)
	.text()

const changed = diff
	.trim()
	.split('\n')
	.filter((line) => /^[DMT]\t/u.test(line))

if (changed.length > 0) {
	invariant.error(changed.join('\n'))
	invariant.error(
		'Migrations in a release are immutable: add a new one with `bun run db:generate --name <change>`',
	)
	exit(1)
}

invariant.log(`Migrations match ${latest}`)
