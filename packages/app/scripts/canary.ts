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

	const rows = Object.entries(report.checks).map(([check, state]) =>
		Object.assign(state, { check }),
	)

	// oxlint-disable-next-line eslint/no-console -- invariant has no table()
	console.table(rows)
	failed = rows.some((row) => row.status === 'shape')
} finally {
	shutdownMinter()
}

if (failed) {
	// oxlint-disable-next-line eslint/no-undef
	process.exit(1)
}
