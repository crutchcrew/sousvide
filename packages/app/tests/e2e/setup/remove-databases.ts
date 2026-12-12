import { argv, file, sleep } from 'bun'
import process from 'node:process'

/*
 * `bun remove-databases.ts <pid,pid,…> <path>…`: waits until none of the processes runs any more (a
 * minute at most), then deletes each SQLite database with its -wal and -shm files. Started detached
 * by global-teardown.ts.
 */

const [pids = '', ...paths] = argv.slice(2)

function running(pid: number): boolean {
	try {
		process.kill(pid, 0)

		return true
	} catch {
		return false
	}
}

const waiting = pids
	.split(',')
	.map(Number)
	.filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid)

const deadline = Date.now() + 60_000

while (waiting.some((pid) => running(pid)) && Date.now() < deadline) {
	// oxlint-disable-next-line eslint/no-await-in-loop
	await sleep(200)
}

for (const path of paths) {
	for (const suffix of ['', '-wal', '-shm']) {
		try {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await file(`${path}${suffix}`).delete()
		} catch {
			// Already gone
		}
	}
}
