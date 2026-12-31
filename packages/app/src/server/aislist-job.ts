// Side-effect module: importing it registers the AiSList sync job. `src/jobs.ts` imports it at startup.

import { invariant } from '@crutchcrew/invariant'

import { syncAislist } from './aislist'
import { settleAislistReports } from './aislist-reports'
import { config } from './config'
import { registerJob } from './jobs/runner'

const DAY = 24 * 60 * 60_000

const FIRST_DELAY_MS = 2 * 60_000

if (config.aislist) {
	registerJob({
		name: 'aislist-sync',
		intervalMs: DAY,
		firstDelayMs: () => FIRST_DELAY_MS,
		// A failed download throws, so the runner records it as a failed run and the next day retries.
		run: async () => {
			const { total, inserted, removed, source } = await syncAislist()
			const settled = settleAislistReports()

			invariant.log(
				`[jobs] aislist-sync: source=${source} host=${new URL(config.aislistUrl).host} total=${total} inserted=${inserted} removed=${removed} reports_settled=${settled}`,
			)
		},
	})
}
