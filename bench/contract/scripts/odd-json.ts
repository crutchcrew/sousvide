/*
 * JSON bodies `JSON.parse` takes that a strict reader (`serde_json`) refuses: a number past
 * `f64` (`1e400`, `Infinity` in JavaScript), a lone surrogate escape (`"\ud800"`, which bun:sqlite
 * stores as U+FFFD while `JSON.stringify` writes it back as the escape) and nesting deeper than 128
 * levels. The areas' scripts send them to every route that reads a JSON body.
 */
import type { Json } from '../lib/script'

/** A lone high and a lone low surrogate, as JSON escapes (raw text, for `raw`). */
export const HIGH = String.raw`\ud800`

export const LOW = String.raw`\udfff`

/** `levels` arrays nested in one another, as JSON text. */
export function nested(levels: number): string {
	return `${'['.repeat(levels)}${']'.repeat(levels)}`
}

/**
 * An object's JSON text: `json`'s members, then `extra`'s, whose keys and values are JSON text as
 * is (a key `a\ud800`, a value `1e400` or `nested(200)`), which `JSON.stringify` can't write.
 */
export function raw(json: Record<string, Json>, extra: Record<string, string>): string {
	const members = [
		...Object.entries(json).map(
			([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`,
		),
		...Object.entries(extra).map(([key, value]) => `"${key}":${value}`),
	]

	return `{${members.join(',')}}`
}

/** A JSON string literal holding `text` with `escape` (`HIGH`, `LOW`) in its middle. */
export function lone(text: string, escape = HIGH): string {
	return `"${text}${escape}${text}"`
}
