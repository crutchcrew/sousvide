/** A backup directory of real dated copies, and byte-level snapshots of it, for backup specs. */

import { $, CryptoHasher, file, Glob } from 'bun'
import type { Database } from 'bun:sqlite'
import { join } from 'node:path'

/** The error `promise` rejects with; Bun types the `rejects` matcher as void, which lint won't await. */
export async function failure(promise: Promise<unknown>): Promise<Error | null> {
	try {
		await promise

		return null
	} catch (error) {
		return error instanceof Error
			? error
			: new Error('Rejected with a non-Error value', { cause: error })
	}
}

// Seven daily backups, Monday to Sunday, so one more makes the Monday the first to go.
const DAYS = [
	'2026-01-05',
	'2026-01-06',
	'2026-01-07',
	'2026-01-08',
	'2026-01-09',
	'2026-01-10',
	'2026-01-11',
]

export const OLDEST = 'sousvide-2026-01-05T02-00-00.db'

/** The SHA-256 of the file at `path`, as hex. */
export async function digest(path: string): Promise<string> {
	return new CryptoHasher('sha256').update(await file(path).bytes()).digest('hex')
}

/** Every file in `dir`, hidden ones included, mapped to its digest. */
export async function snapshot(dir: string): Promise<Record<string, string>> {
	const names = await Array.fromAsync(new Glob('*').scan({ cwd: dir, dot: true }))

	const entries = await Promise.all(
		names.map(async (name) => digest(join(dir, name)).then((result) => [name, result] as const)),
	)

	return Object.fromEntries(entries)
}

/** Writes seven real backup databases from `source`, Monday 2026-01-05 to Sunday 2026-01-11. */
export async function seedBackups(source: Database, dir: string): Promise<void> {
	await $`mkdir -p ${dir}`

	for (const day of DAYS) {
		source.run(`VACUUM INTO '${join(dir, `sousvide-${day}T02-00-00.db`)}'`)
	}
}
