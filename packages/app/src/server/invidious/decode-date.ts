/* Src/invidious/helpers/utils.cr decode_date at UPSTREAM.sha (57cc097). */
/* `reference` is the moment a relative text such as "3 days ago" is measured from; it is never mutated. */
export function decodeDate(text: string, reference = new Date()): number {
	const now = new Date(reference)

	if (text === 'today') {
		return Math.floor(now.getTime() / 1000)
	}

	if (text === 'yesterday') {
		return Math.floor(now.getTime() / 1000) - 86_400
	}

	if (/^\d{4}$/u.test(text)) {
		return Date.UTC(Number(text), 0, 1) / 1000
	}

	if (/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/u.test(text)) {
		return Date.parse(`${text} UTC`) / 1000
	}

	const match = /(?<count>\d+) ?(?<span>[smhdwy]\w*) ago/u.exec(text)

	if (!match?.groups) {
		return 0
	}

	const count = Number(match.groups.count)
	const { span } = match.groups

	if (span.startsWith('mo') || span.startsWith('y')) {
		const day = now.getUTCDate()
		now.setUTCDate(1)
		now.setUTCMonth(now.getUTCMonth() - count * (span.startsWith('y') ? 12 : 1))
		const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
		now.setUTCDate(Math.min(day, lastDay))

		return Math.floor(now.getTime() / 1000)
	}

	const unit = [
		['s', 1],
		['mi', 60],
		['h', 3600],
		['d', 86_400],
		['w', 604_800],
	] as const

	const seconds = unit.find(([prefix]) => span.startsWith(prefix))?.[1]

	return seconds === undefined ? 0 : Math.floor(now.getTime() / 1000) - count * seconds
}
