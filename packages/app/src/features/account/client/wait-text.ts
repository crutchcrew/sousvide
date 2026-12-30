import { formatUnit } from '@sousvide/ui/format'

/** A wait the server asked for, in the largest sensible unit: "45 seconds", "15 minutes", "3 hours". */
export function waitText(seconds: number, locale: string): string {
	if (seconds < 60) {
		return formatUnit(seconds, 'second', locale)
	}

	return seconds < 2 * 60 * 60
		? formatUnit(Math.ceil(seconds / 60), 'minute', locale)
		: formatUnit(Math.ceil(seconds / 3600), 'hour', locale)
}
