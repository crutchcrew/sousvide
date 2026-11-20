/* Copied from iv-org/invidious src/invidious/jobs/statistics_refresh_job.cr at UPSTREAM.sha
 * (57cc097), restricted to the discovery fields sousvide exposes per plan A8. */
import { type } from 'arktype'

export const statsContract = type({
	'+': 'reject',
	version: '"2.0"',
	software: {
		'+': 'reject',
		name: '"invidious"',
		version: 'string',
		branch: 'string',
	},
	openRegistrations: 'boolean',
})
