/*
 * Creating the database, its backups and the data directory owner-only, whatever umask the process was
 * started with. Only what the app creates gets these modes: a directory or file that already exists
 * keeps the one its operator gave it.
 */
import { closeSync, mkdirSync, openSync, statSync } from 'node:fs'
import { umask } from 'node:process'

import { invariant } from '@crutchcrew/invariant'

/**
 * Creates `dir` and any missing parent owner-only (0700, whatever the umask). Returns whether it created
 * `dir`: false when it was already there, and then its mode is left as it is.
 */
export function createPrivateDir(dir: string): boolean {
	return withPrivateUmask(() => mkdirSync(dir, { recursive: true, mode: 0o700 })) !== undefined
}

/** Directories already reported as open to other users, so each is reported once. */
const reportedOpenDirs = new Set<string>()

/**
 * Creates `dir` like `createPrivateDir`. One that already exists is the operator's and keeps its mode;
 * if other users can read or enter it, says so once, with `label` naming who is asking.
 */
export function preparePrivateDir(dir: string, label: string): void {
	if (createPrivateDir(dir) || reportedOpenDirs.has(dir)) {
		return
	}

	const permissions = statSync(dir).mode % 0o1000

	// The last octal digit holds the bits for other users.
	if (permissions % 0o10 !== 0) {
		reportedOpenDirs.add(dir)
		invariant.warn(
			`${label} ${dir} is open to other users (mode ${permissions.toString(8).padStart(4, '0')}). Files sousvide creates in it are owner-only (0600), but its listing and any older files are not; restrict it with chmod 700 if nothing else needs it.`,
		)
	}
}

/**
 * Creates `path` empty and owner-only (0600, whatever the umask) unless it already exists, which then keeps its mode.
 * SQLite gives the `-wal`, `-shm` and `-journal` files it creates the mode of their database file, so a
 * database created here keeps all of them owner-only.
 */
export function createPrivateFileIfMissing(path: string): void {
	try {
		withPrivateUmask(() => {
			closeSync(openSync(path, 'wx', 0o600))
		})
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
			return
		}

		throw error
	}
}

/**
 * Runs `create` with the umask set to 077, so what it creates is owner-only, and keeps the owner's own
 * bits even under a umask that drops them. Also for a file the app can't create first, such as the
 * target of `VACUUM INTO`, which SQLite refuses to write over even when empty. The umask belongs to the whole process, so `create` must be synchronous: no other JavaScript runs
 * before the umask is put back.
 */
export function withPrivateUmask<T>(create: () => T): T {
	const previous = umask(0o077)

	try {
		return create()
	} finally {
		umask(previous)
	}
}
