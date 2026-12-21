/*
 * Fuzzy search over a transcript's lines. The transcript dialog imports this module the first time
 * someone types in its search field, so uFuzzy stays out of the watch page's bundle.
 */
import UFuzzy from '@leeoniya/ufuzzy'
import type { TranscriptCue } from '@sousvide/player/transcript'

/** A line the query found: its index in the cues and the `[start, end)` parts of its text to mark. */
export interface CueMatch {
	index: number
	ranges: [number, number][]
}

/** How many words of the next line each line is searched with, for a phrase split across two. */
const NEXT_WORDS = 4

type TermRules = ReturnType<NonNullable<UFuzzy.Options['intraRules']>>

const EXACT: TermRules = {
	intraSlice: [1, Number.POSITIVE_INFINITY],
	intraIns: 0,
	intraSub: 0,
	intraTrn: 0,
	intraDel: 0,
}

const ONE_TYPO: TermRules = {
	intraSlice: [1, Number.POSITIVE_INFINITY],
	intraIns: 1,
	intraSub: 1,
	intraTrn: 1,
	intraDel: 1,
}

/*
 * One typo per word (a wrong, swapped, missing or extra letter after the first), none in words of up
 * to three letters, where one would match almost anything. Words are letters and digits in any
 * script, so Cyrillic or Greek work too; uFuzzy's defaults are ASCII only.
 */
const fuzzy = new UFuzzy({
	unicode: true,
	interSplit: String.raw`[^\p{L}\p{N}']+`,
	intraSplit: String.raw`\p{Ll}\p{Lu}`,
	intraBound: String.raw`\p{L}\d|\d\p{L}|\p{Ll}\p{Lu}`,
	intraChars: String.raw`[\p{L}\p{N}']`,
	intraContr: String.raw`'\p{L}{1,2}\b`,
	// oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- `IntraMode` is an ambient const enum, which isolated modules can't read at runtime; 1 is `SingleError`
	intraMode: 1,
	intraRules: (term) => (term.length <= 3 ? EXACT : ONE_TYPO),
})

/** `[s0, e0, s1, e1, …]` as pairs. */
function pairs(flat: readonly number[]): [number, number][] {
	const out: [number, number][] = []

	for (let index = 0; index + 1 < flat.length; index += 2) {
		out.push([flat[index] ?? 0, flat[index + 1] ?? 0])
	}

	return out
}

/** Sorted, with overlapping and touching ranges joined. */
function merge(ranges: [number, number][]): [number, number][] {
	const out: [number, number][] = []

	for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0])) {
		const last = out.at(-1)

		if (last && start <= last[1]) {
			last[1] = Math.max(last[1], end)
		} else {
			out.push([start, end])
		}
	}

	return out
}

/**
 * Prepares `cues` for searching and returns the search: every word of the query has to match, in
 * any order, and the lines come back in time order. Accents don't count (`cafe` finds `café`). A
 * line is searched together with the start of the next one, but it is only a match when part of
 * the query lands in its own text, so a phrase split across two lines finds the first of them.
 */
export function cueSearch(cues: readonly TranscriptCue[]): (query: string) => CueMatch[] {
	// `latinize` swaps one character for one, so offsets in the haystack are offsets in the text.
	const haystack = UFuzzy.latinize(
		cues.map((cue, index) => {
			const next = cues[index + 1]?.text.split(' ').slice(0, NEXT_WORDS).join(' ') ?? ''

			return `${cue.text} ${next}`
		}),
	)

	return (query) => {
		const terms = fuzzy.split(UFuzzy.latinize(query))
		let found: Map<number, [number, number][]> | null = null

		// UFuzzy keeps its terms in order; one pass per word lets them come in any order.
		for (const term of terms) {
			const candidates = found ? [...found.keys()] : undefined
			const idxs = fuzzy.filter(haystack, term, candidates)

			if (!idxs || idxs.length === 0) {
				return []
			}

			const info = fuzzy.info(idxs, haystack, term)
			const next = new Map<number, [number, number][]>()

			for (const [position, index] of info.idx.entries()) {
				next.set(index, [...(found?.get(index) ?? []), ...pairs(info.ranges[position] ?? [])])
			}

			found = next
		}

		if (!found) {
			return []
		}

		return [...found]
			.toSorted(([a], [b]) => a - b)
			.flatMap(([index, ranges]) => {
				const length = cues[index]?.text.length ?? 0

				const own = ranges
					.filter(([start]) => start < length)
					.map(([start, end]): [number, number] => [start, Math.min(end, length)])

				return own.length > 0 ? [{ index, ranges: merge(own) }] : []
			})
	}
}

/** `text` cut into the parts a match marks and the parts between them, for rendering without HTML. */
export function markedParts(
	text: string,
	ranges: readonly [number, number][],
): { text: string; marked: boolean }[] {
	const parts: { text: string; marked: boolean }[] = []
	let at = 0

	for (const [start, end] of ranges) {
		if (start > at) {
			parts.push({ text: text.slice(at, start), marked: false })
		}

		parts.push({ text: text.slice(start, end), marked: true })
		at = end
	}

	if (at < text.length) {
		parts.push({ text: text.slice(at), marked: false })
	}

	return parts
}
