/**
 * What the server keeps in the system temp directory while it handles an import, so a spec can see
 * who may read it and that it is gone afterwards.
 */

import { Glob } from 'bun'
import { readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { umask } from 'node:process'

/** The files and directories in the system temp directory whose names start with `prefix`. */
export function tempEntries(prefix: string): string[] {
	return [...new Glob(`${prefix}*`).scanSync({ cwd: tmpdir(), onlyFiles: false })].toSorted()
}

/** The permission bits of `path` in octal, `600` for an owner-only file. */
function permissions(path: string): string {
	return statSync(path).mode.toString(8).slice(-3)
}

/**
 * The permission bits of each `prefix` entry that is not in `before`: the entry itself as `.`, then
 * each file in it when it is a directory.
 */
export function tempModes(prefix: string, before: string[]): Record<string, string>[] {
	return tempEntries(prefix)
		.filter((name) => !before.includes(name))
		.map((name) => {
			const entry = join(tmpdir(), name)
			const inside = statSync(entry).isDirectory() ? readdirSync(entry) : []

			const modes: [string, string][] = [
				['.', permissions(entry)],
				...inside.map((child): [string, string] => [child, permissions(join(entry, child))]),
			]

			return Object.fromEntries(modes)
		})
}

/** Runs `use` with `mask` as the process umask, then puts the previous one back. */
export async function withUmask<T>(mask: number, use: () => Promise<T>): Promise<T> {
	const previous = umask(mask)

	try {
		return await use()
	} finally {
		umask(previous)
	}
}
