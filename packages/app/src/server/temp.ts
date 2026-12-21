import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Runs `use` with a new directory in the system temp directory that only this user can enter
 * (`mkdtemp` makes it 0700 at most, whatever the umask), then removes it with everything in it. Files of a
 * user's export go in here, so other local accounts can't read them while they exist.
 */
export async function withPrivateTempDir<T>(
	prefix: string,
	use: (dir: string) => Promise<T>,
): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), prefix))

	try {
		return await use(dir)
	} finally {
		// oxlint-disable-next-line eslint/no-empty-function -- a failed cleanup must not replace the result
		await rm(dir, { recursive: true, force: true }).catch(() => {})
	}
}

/**
 * Creates `path` empty and owner-only (0600 at most) before any byte goes in, failing if it exists. Bun's
 * `write(path, data, { mode })` leaves the mode to the umask, so the file is made here first.
 */
export async function createPrivateFile(path: string): Promise<void> {
	const handle = await open(path, 'wx', 0o600)

	await handle.close()
}
