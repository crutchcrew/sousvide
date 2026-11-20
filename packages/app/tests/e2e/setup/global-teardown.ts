import { $, env } from 'bun'

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export default async function teardown() {
	for (const path of [env.E2E_DATABASE_PATH, env.E2E_DOCS_DATABASE_PATH]) {
		if (path !== undefined && path !== '') {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await $`rm -f ${path} ${`${path}-wal`} ${`${path}-shm`}`
		}
	}
}
