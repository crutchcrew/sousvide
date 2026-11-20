const SPANS: [string, number][] = [
	['year', 31_536_000],
	['month', 2_592_000],
	['week', 604_800],
	['day', 86_400],
	['hour', 3600],
	['minute', 60],
	['second', 1],
]

/* Src/invidious/helpers/utils.cr recode_date at UPSTREAM.sha: the largest whole unit, in English. */
export function relativeDate(epochSeconds: number, nowMs = Date.now()): string {
	const elapsed = Math.max(0, Math.floor(nowMs / 1000) - epochSeconds)

	const [name, size] = SPANS.find(([, span]) => elapsed >= span) ?? ['second', 1]

	const count = Math.floor(elapsed / size)

	return `${count} ${name}${count === 1 ? '' : 's'} ago`
}
