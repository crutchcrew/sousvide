import { Glob } from 'bun'
import { type Changes, Database, type SQLQueryBindings } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { drizzle } from 'drizzle-orm/bun-sqlite'

import { sessionFactory } from '#tests/factories/session'
import { userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { sessionsTable } from '../db/schema/users'
import { render } from '../metrics'
import { maintainDatabase, sweepExpiredSessions } from './maintenance'
import { acquireLease, type Job, jobStats, releaseLease, runJob } from './runner'

/** A database whose pragmas fail, as a locked or read-only database would fail them. */
class FailingPragmas extends Database {
	public override run(sql: string, ...bindings: SQLQueryBindings[][]): Changes {
		if (sql.startsWith('PRAGMA')) {
			throw new Error('database is locked')
		}

		return super.run(sql, ...bindings)
	}
}

/** The value of `sousvide_<name>{job="<job>"}` in the real `/metrics` output. */
function metric(name: string, job: string): number | undefined {
	const prefix = `sousvide_${name}{job="${job}"} `

	const line = render()
		.split('\n')
		.find((candidate) => candidate.startsWith(prefix))

	return line === undefined ? undefined : Number(line.slice(prefix.length))
}

/** The error `promise` rejects with; Bun types the `rejects` matcher as void, which lint won't await. */
async function failure(promise: Promise<unknown>): Promise<Error | null> {
	try {
		await promise

		return null
	} catch (error) {
		return error instanceof Error
			? error
			: new Error('Rejected with a non-Error value', { cause: error })
	}
}

/** Backups `runBackup` wrote to `dir`. */
async function backups(dir: string): Promise<string[]> {
	return Array.fromAsync(new Glob('sousvide-*.db').scan({ cwd: dir }))
}

describe('maintenance jobs', () => {
	const root = mkdtempSync(join(tmpdir(), 'sousvide-maintenance-'))

	// A backup directory under a regular file: `mkdir -p` fails, as on an unmounted or read-only volume.
	const blocker = join(root, 'not-a-directory')
	const unavailable = join(blocker, 'backups')

	beforeAll(() => {
		// `runJob` skips a run while another process holds the runner's lease, which would only show up
		// as a missing metric. Take it up front so that case fails here, saying why.
		if (!acquireLease('jobs', globalThis.sousvideJobOwner ?? '', 60_000)) {
			throw new Error(
				'Another process holds the job runner lease in sousvide.db; rerun when it is done',
			)
		}

		writeFileSync(blocker, '')
	})

	afterAll(() => {
		// `runJob` takes the runner's lease in the shared test database; leave it free for the next run.
		releaseLease('jobs', globalThis.sousvideJobOwner ?? '')
		rmSync(root, { recursive: true, force: true })
	})

	it('counts failed db-maintenance runs until the alert fires, and a good run resets the streak', async () => {
		const { sqlite } = createTestDb(join(root, 'live.db'))
		const available = join(root, 'backups')
		let dir = unavailable

		const job: Job = {
			name: 'db-maintenance',
			intervalMs: 60_000,
			run: async () => {
				await maintainDatabase(sqlite, dir)
			},
		}

		for (let i = 0; i < 3; i += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await runJob(job)
		}

		expect(metric('job_runs_total', 'db-maintenance')).toBe(3)
		expect(metric('job_failures_total', 'db-maintenance')).toBe(3)
		// The shipped SousvideJobFailing alert: sousvide_job_consecutive_failures >= 3.
		expect(metric('job_consecutive_failures', 'db-maintenance')).toBe(3)
		expect(jobStats()['db-maintenance'].lastError).toStartWith('backup failed: ')

		dir = available
		await runJob(job)

		expect(await backups(available)).toHaveLength(1)
		expect(metric('job_runs_total', 'db-maintenance')).toBe(4)
		expect(metric('job_failures_total', 'db-maintenance')).toBe(3)
		expect(metric('job_consecutive_failures', 'db-maintenance')).toBe(0)
		expect(jobStats()['db-maintenance'].lastError).toBeNull()
	})

	it('still backs up when the pragma step fails, and counts the run as failed', async () => {
		const database = new FailingPragmas(join(root, 'failing-pragmas.db'))
		database.run('CREATE TABLE kept (n INTEGER)')
		database.run('INSERT INTO kept VALUES (1)')
		const dir = join(root, 'pragma-backups')

		const job: Job = {
			name: 'db-maintenance-pragma',
			intervalMs: 60_000,
			run: async () => {
				await maintainDatabase(database, dir)
			},
		}

		await runJob(job)

		const written = await backups(dir)
		expect(written).toHaveLength(1)

		const copy = new Database(join(dir, written[0]), { readonly: true })
		expect(copy.query('SELECT n FROM kept').all()).toEqual([{ n: 1 }])
		copy.close()

		expect(metric('job_failures_total', 'db-maintenance-pragma')).toBe(1)
		expect(metric('job_consecutive_failures', 'db-maintenance-pragma')).toBe(1)
		expect(jobStats()['db-maintenance-pragma'].lastError).toBe('pragma failed: database is locked')
	})

	it('names both steps when both fail', async () => {
		const error = await failure(maintainDatabase(new FailingPragmas(':memory:'), unavailable))

		expect(error).toBeInstanceOf(AggregateError)
		expect(error?.message).toStartWith('pragma failed: database is locked; backup failed: ')
	})

	it('counts a failed session-sweep run, and a good run resets the streak', async () => {
		const broken = new Database(':memory:')
		broken.close()
		const { db } = createTestDb()
		let database = drizzle({ client: broken })

		const job: Job = {
			name: 'session-sweep',
			intervalMs: 60_000,
			run: async () => {
				sweepExpiredSessions(database)
			},
		}

		await runJob(job)

		expect(metric('job_failures_total', 'session-sweep')).toBe(1)
		expect(metric('job_consecutive_failures', 'session-sweep')).toBe(1)

		const user = await userRowFactory.transient({ db }).create()
		await sessionFactory.transient({ db }).create({ userId: user.id })

		database = db
		await runJob(job)

		expect(db.select().from(sessionsTable).all()).toEqual([])
		expect(metric('job_runs_total', 'session-sweep')).toBe(2)
		expect(metric('job_failures_total', 'session-sweep')).toBe(1)
		expect(metric('job_consecutive_failures', 'session-sweep')).toBe(0)
	})
})
