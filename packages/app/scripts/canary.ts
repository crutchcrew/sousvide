import { invariant } from '@crutchcrew/invariant'

import '#/bootstrap'
import { shutdownMinter } from '#/features/player/server/po-token'
import { runCanary } from '#/server/canary'

let failed = false

try {
	const report = await runCanary()

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (report.skipped) {
		invariant.log('Canary skipped: YouTube is degraded.')
	}

	// oxlint-disable-next-line eslint/no-console -- invariant has no table()
	console.table(
		Object.entries(report.checks).map(([check, state]) => {
			if (state.status === 'shape') {
				failed = true
			}

			return Object.assign(state, { check })
		}),
	)
} finally {
	shutdownMinter()
}

// oxlint-disable-next-line typescript/no-unnecessary-condition
if (failed) {
	// oxlint-disable-next-line eslint/no-undef
	process.exit(1)
}
