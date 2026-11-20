/** SQLite's default SQLITE_MAX_VARIABLE_NUMBER; chunk IN (…) queries below this. */
export const SQLITE_VAR_LIMIT = 500

export function chunks<T>(arr: T[], size: number): T[][] {
	const result: T[][] = []

	for (let i = 0; i < arr.length; i += size) {
		result.push(arr.slice(i, i + size))
	}

	return result
}
