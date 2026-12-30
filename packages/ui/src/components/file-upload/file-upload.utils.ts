/** Text of the drop zone and its files; `{size}` and `{name}` stand for the formatted size and the file's name. */
export interface FileUploadStrings {
	/** Accessible name of the empty drop zone. Starts with its headline, so voice control finds it by what it shows. */
	dropzone: string
	/** Headline while files are dragged over the zone. */
	drop: string
	/** The size limit, with `{size}`. */
	maxSize: string
	/** The error for files over the limit, with `{size}`. */
	tooLarge: string
	/** Accessible name of the picked file in single-file mode, with `{name}`. */
	replace: string
	/** Accessible name of a file's remove button, with `{name}`. */
	remove: string
	/** Accessible name of the list of picked files. */
	selected: string
}

export function fillPlaceholder(text: string, name: 'name' | 'size', value: string): string {
	// A replacer function, because a file name may hold a pattern such as `$&`
	return text.replaceAll(`{${name}}`, () => value)
}

const KILOBYTE = 1024

const MEGABYTE = KILOBYTE * 1024

/** A file size with one decimal at most, in units of 1024: "512 bytes", "1.5 kB", "2 MB". */
export function formatFileSize(bytes: number, locale: string): string {
	const options = { style: 'unit', maximumFractionDigits: 1 } as const

	if (bytes < KILOBYTE) {
		// The short form of a byte has no plural in English: "512 byte"
		return new Intl.NumberFormat(locale, { ...options, unit: 'byte', unitDisplay: 'long' }).format(
			bytes,
		)
	}

	return bytes < MEGABYTE
		? new Intl.NumberFormat(locale, { ...options, unit: 'kilobyte' }).format(bytes / KILOBYTE)
		: new Intl.NumberFormat(locale, { ...options, unit: 'megabyte' }).format(bytes / MEGABYTE)
}
