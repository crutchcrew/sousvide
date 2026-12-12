// The job runner's leadership lease (`job_leases`): one process runs the shared jobs at a time.
// sousvide-engine takes its own row (`engine-jobs`, engine/src/jobs/runner.rs) with the same SQL.

import { sqlite } from '../db'

/** Atomic compare-and-set; ownership is checked by RETURNING from the same statement. */
export function acquireLease(name: string, owner: string, ttlMs: number): boolean {
	const now = Date.now()

	return Boolean(
		sqlite
			.query(
				`INSERT INTO job_leases (name, owner, expires_at) VALUES (?, ?, ?)
			ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
			WHERE job_leases.expires_at <= ? OR job_leases.owner = excluded.owner
			RETURNING owner`,
			)
			.get(name, owner, now + ttlMs, now),
	)
}

export function releaseLease(name: string, owner: string): void {
	sqlite.query('DELETE FROM job_leases WHERE name = ? AND owner = ?').run(name, owner)
}
