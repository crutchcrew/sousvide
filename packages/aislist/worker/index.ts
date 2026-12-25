import { type ListBucket, refreshBlocklist } from './blocklist'

interface Env {
	LISTS: ListBucket
}

interface CronEvent {
	cron: string
}

export default {
	async scheduled(_event: CronEvent, env: Env): Promise<void> {
		const refresh = await refreshBlocklist(env.LISTS)

		// oxlint-disable-next-line eslint/no-console -- Workers Logs collects the console.
		console.log(JSON.stringify(refresh))
	},
}
