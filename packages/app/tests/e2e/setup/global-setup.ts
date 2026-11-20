import { env, file } from 'bun'

const path = env.E2E_DATABASE_PATH

// oxlint-disable-next-line typescript/strict-boolean-expressions
if (!path) {
	throw new Error('E2E_DATABASE_PATH is required')
}

for (const suffix of ['', '-wal', '-shm']) {
	try {
		// oxlint-disable-next-line eslint/no-await-in-loop
		await file(`${path}${suffix}`).delete()
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
			throw error
		}
	}
}
