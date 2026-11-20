/** A wait the server asked for, in the largest sensible unit: "45 seconds", "15 minutes", "3 hours". */
export function waitText(seconds: number): string {
	if (seconds < 60) {
		return `${seconds} second${seconds === 1 ? '' : 's'}`
	}

	if (seconds < 2 * 60 * 60) {
		const minutes = Math.ceil(seconds / 60)

		return `${minutes} minute${minutes === 1 ? '' : 's'}`
	}

	return `${Math.ceil(seconds / 3600)} hours`
}
