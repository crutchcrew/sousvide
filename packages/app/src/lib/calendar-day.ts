/** Whether an ISO 8601 date is a day alone ("2026-03-05"), without a time. */
export function isCalendarDay(date: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/u.test(date)
}
