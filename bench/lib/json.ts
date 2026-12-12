/* JSON the harness wrote itself: a child process's output, a result file, the mock's stats. */
import { file } from 'bun'

/** Reads a JSON file that this harness wrote from a `T`. */
export async function readOwnJson<T>(path: string): Promise<T> {
	const value: unknown = await file(path).json()

	// SAFETY: only files the harness writes with JSON.stringify of a `T` are read through here.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	return value as T
}

/** Reads a JSON response from the harness's own mock or bench endpoint, which answers a `T`. */
export async function responseJson<T>(response: Response): Promise<T> {
	const value: unknown = await response.json()

	// SAFETY: only the mock's `/__mock` (MockStats) and `/api/bench/jobs` (JobStats) are read here.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	return value as T
}
