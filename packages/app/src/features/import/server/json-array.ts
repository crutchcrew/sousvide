/** Why the input isn't a JSON array: it parses as something else, or doesn't parse at all. */
export class JsonArrayError extends Error {
	public readonly reason: 'not-an-array' | 'invalid-json'

	public constructor(reason: 'not-an-array' | 'invalid-json') {
		super(reason)
		this.name = 'JsonArrayError'
		this.reason = reason
	}
}

const CODE = {
	tab: 9,
	lineFeed: 10,
	carriageReturn: 13,
	space: 32,
	quote: 34,
	comma: 44,
	backslash: 92,
	openBracket: 91,
	closeBracket: 93,
	openBrace: 123,
	closeBrace: 125,
} as const

/** What `JSON.parse` returns. */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue }

function isJsonValue(value: unknown): value is JsonValue {
	const tag = Object.prototype.toString.call(value)

	if (
		tag === '[object Null]' ||
		tag === '[object String]' ||
		tag === '[object Number]' ||
		tag === '[object Boolean]'
	) {
		return true
	}

	if (Array.isArray(value)) {
		return value.every((entry) => isJsonValue(entry))
	}

	if (value instanceof Object) {
		return Object.values(value).every((entry) => isJsonValue(entry))
	}

	return false
}

interface Scan {
	phase: 'start' | 'array' | 'done'
	/** Text of the element being read that came from earlier chunks. */
	carried: string[]
	inElement: boolean
	lastWasComma: boolean
	inString: boolean
	escaped: boolean
	/** Nesting inside the array's own elements. */
	depth: number
	/** Where the element being read starts in the current chunk. */
	start: number
	/** The chunk being scanned, and the elements found in it so far. */
	text: string
	out: JsonValue[]
}

function isWhitespace(code: number): boolean {
	return (
		code === CODE.space ||
		code === CODE.tab ||
		code === CODE.lineFeed ||
		code === CODE.carriageReturn
	)
}

function endElement(scan: Scan, end: number): void {
	if (!scan.inElement) {
		return
	}

	const whole = `${scan.carried.join('')}${scan.text.slice(scan.start, end)}`
	scan.carried = []
	scan.inElement = false

	try {
		const value: unknown = JSON.parse(whole)

		if (!isJsonValue(value)) {
			throw new JsonArrayError('invalid-json')
		}

		scan.out.push(value)
	} catch {
		throw new JsonArrayError('invalid-json')
	}
}

function trackNesting(scan: Scan, code: number): void {
	if (code === CODE.quote) {
		scan.inString = true
	} else if (code === CODE.openBracket || code === CODE.openBrace) {
		scan.depth += 1
	} else if (code === CODE.closeBracket || code === CODE.closeBrace) {
		scan.depth -= 1
	}
}

function stepStart(scan: Scan, code: number): void {
	if (isWhitespace(code)) {
		return
	}

	if (code !== CODE.openBracket) {
		throw new JsonArrayError(code === CODE.openBrace ? 'not-an-array' : 'invalid-json')
	}

	scan.phase = 'array'
}

function stepString(scan: Scan, code: number): void {
	if (scan.escaped) {
		scan.escaped = false
	} else if (code === CODE.backslash) {
		scan.escaped = true
	} else if (code === CODE.quote) {
		scan.inString = false
	}
}

function stepArray(scan: Scan, i: number, code: number): void {
	if (scan.depth === 0 && code === CODE.comma) {
		if (scan.lastWasComma || !scan.inElement) {
			throw new JsonArrayError('invalid-json')
		}

		endElement(scan, i)
		scan.lastWasComma = true
	} else if (scan.depth === 0 && code === CODE.closeBracket) {
		if (scan.lastWasComma) {
			throw new JsonArrayError('invalid-json')
		}

		endElement(scan, i)
		scan.phase = 'done'
	} else if (!isWhitespace(code)) {
		if (!scan.inElement) {
			scan.inElement = true
			scan.start = i
		}

		scan.lastWasComma = false

		trackNesting(scan, code)
	}
}

function step(scan: Scan, i: number): void {
	const code = scan.text.codePointAt(i) ?? 0

	if (scan.phase === 'start') {
		stepStart(scan, code)
	} else if (scan.phase === 'done') {
		if (!isWhitespace(code)) {
			throw new JsonArrayError('invalid-json')
		}
	} else if (scan.inString) {
		stepString(scan, code)
	} else {
		stepArray(scan, i, code)
	}
}

/** The elements that end inside `text`; an element that runs past it is carried to the next chunk. */
function scanChunk(scan: Scan, text: string): JsonValue[] {
	scan.text = text
	scan.out = []
	scan.start = 0

	for (let i = 0; i < text.length; i += 1) {
		step(scan, i)
	}

	if (scan.inElement) {
		scan.carried.push(text.slice(scan.start))
	}

	return scan.out
}

/**
 * Yields the elements of a top-level JSON array one at a time, parsing each on its own, so memory
 * holds the chunk being read and one element rather than the whole file and its parsed tree. The
 * scanner only tracks strings and nesting to find element boundaries; `JSON.parse` validates each
 * element. Throws `JsonArrayError` when the input isn't a JSON array.
 */
export async function* jsonArrayElements(
	stream: ReadableStream<Uint8Array>,
): AsyncGenerator<JsonValue> {
	const decoder = new TextDecoder()

	const scan: Scan = {
		phase: 'start',
		carried: [],
		inElement: false,
		lastWasComma: false,
		inString: false,
		escaped: false,
		depth: 0,
		start: 0,
		text: '',
		out: [],
	}

	for await (const bytes of stream) {
		yield* scanChunk(scan, decoder.decode(bytes, { stream: true }))
	}

	if (scan.phase !== 'done') {
		throw new JsonArrayError('invalid-json')
	}
}
