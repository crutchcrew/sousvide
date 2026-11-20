/*
 * The package's constants, apart from the loader: importing them doesn't pull in the bundled CSV,
 * so code that bundles without Vite's `?raw` support (the admin CLI) can use them.
 */

export const CHANNEL_ID_PATTERN = /^UC[\w-]{22}$/u

/* The committed list a running instance downloads; it resolves once the repository is public. */
export const AISLIST_CSV_URL =
	'https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv'

/** A list this short means the download is broken, not that nearly every channel left the list. */
export const MIN_CHANNELS = 1000
