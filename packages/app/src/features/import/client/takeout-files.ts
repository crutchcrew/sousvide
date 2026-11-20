import { zip } from 'fflate'

import { SNIFF_BYTES, takeoutKind, type TakeoutKind } from '#/lib/takeout-content'

/* Where the server looks for each kind of file: Takeout's English paths. */
const PATHS: Record<Exclude<TakeoutKind, 'playlist'>, string> = {
	subscriptions: 'subscriptions/subscriptions.csv',
	history: 'history/watch-history.json',
}

/** What a loose file holds, from how it begins: Takeout names its files in the account's language. */
async function kindOf(file: File): Promise<TakeoutKind | null> {
	return takeoutKind(await file.slice(0, SNIFF_BYTES).text())
}

/** A single file that is Takeout data whatever it is called, so it is packed like the files known by name. */
export async function isLooseTakeout(file: File): Promise<boolean> {
	return (await kindOf(file)) !== null
}

/**
 * The body of a Takeout import: the whole Takeout `.zip` as it is, or loose Takeout files packed into
 * a zip under the folders Takeout puts them in, so the server reads one format either way.
 */
export async function takeoutBody(files: File[]): Promise<Blob> {
	if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
		return files[0]
	}

	const entries: Record<string, Uint8Array> = {}

	for (const file of files) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		const path = await takeoutPath(file)

		// Two files of one kind would silently replace each other in the archive.
		if (Object.hasOwn(entries, path)) {
			throw new Error(
				`“${file.name}” holds the same data as another file. Drop one export at a time`,
			)
		}

		// oxlint-disable-next-line eslint/no-await-in-loop
		entries[path] = new Uint8Array(await file.arrayBuffer())
	}

	/* Stored, not compressed: the server inflates it again right away. */
	const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
		zip(entries, { level: 0 }, (error, data) => {
			if (error) {
				reject(error)
			} else {
				resolve(new Uint8Array(data))
			}
		})
	})

	return new Blob([bytes], { type: 'application/zip' })
}

/** Where Takeout keeps a file in English: from its name, or from its content when the name is translated. */
async function takeoutPath(file: File): Promise<string> {
	const name = file.name.toLowerCase()

	if (name === 'subscriptions.csv') {
		return `subscriptions/${file.name}`
	}

	if (name === 'watch-history.json') {
		return `history/${file.name}`
	}

	const kind = await kindOf(file)

	if (kind !== null && kind !== 'playlist') {
		return PATHS[kind]
	}

	// A playlist's title is its file name, so that is kept.
	if (name.endsWith('.csv')) {
		return `playlists/${file.name}`
	}

	throw new Error(
		`“${file.name}” isn’t a Takeout file. Drop the subscriptions .csv, the playlist .csv files, the watch history .json, or the whole .zip`,
	)
}
