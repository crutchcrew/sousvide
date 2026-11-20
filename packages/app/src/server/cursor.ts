import { type, type Type } from 'arktype'

import { HttpError } from './http'

/*
 * The one pagination cursor of the native API: `sv1.` and the
 * base64url JSON of the list's kind and its payload, which is a page number, a YouTube
 * continuation or a keyset. Clients treat it as opaque. It is not signed, so the payload is
 * client input: the kind's schema bounds it, and the list checks what it names like any other
 * parameter.
 */
const PREFIX = 'sv1.'

const envelope = type({ k: 'string', p: 'unknown' })

/** One list's cursors: the tag they carry, and the schema a payload must match to be decoded. */
export interface CursorKind<Schema extends Type> {
	name: string
	schema: Schema
}

/** Declares a list's cursor. Give every list its own `name`: that is what keeps cursors apart. */
export function cursorKind<Schema extends Type>(name: string, schema: Schema): CursorKind<Schema> {
	return { name, schema }
}

/** Whether `value` is a cursor this server made, as opposed to a raw YouTube token. */
export function isServerCursor(value: string): boolean {
	return value.startsWith(PREFIX)
}

export function encodeCursor<Schema extends Type>(
	kind: CursorKind<Schema>,
	payload: Schema['infer'],
): string {
	const bytes = new TextEncoder().encode(JSON.stringify({ k: kind.name, p: payload }))

	return PREFIX + bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
}

function parseEnvelope(value: string): typeof envelope.infer | null {
	if (!isServerCursor(value)) {
		return null
	}

	try {
		const bytes = Uint8Array.fromBase64(value.slice(PREFIX.length), { alphabet: 'base64url' })
		const parsed = envelope(JSON.parse(new TextDecoder().decode(bytes)))

		return parsed instanceof type.errors ? null : parsed
	} catch {
		return null
	}
}

/**
 * The payload of a cursor of this `kind`. Throws 400 `INVALID_CURSOR` for anything else: a value
 * that is not a cursor, another list's cursor, or a payload the kind's schema refuses.
 */
export function decodeCursor<Schema extends Type>(
	kind: CursorKind<Schema>,
	value: string,
): Schema['infer'] {
	const parsed = parseEnvelope(value)
	const payload = parsed?.k === kind.name ? kind.schema(parsed.p) : null

	if (payload === null || payload instanceof type.errors) {
		throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor')
	}

	return payload
}
