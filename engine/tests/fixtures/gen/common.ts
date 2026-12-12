import { CryptoHasher, write } from 'bun'
import { join } from 'node:path'

/** Where the fixtures go: `engine/tests/fixtures`. */
const OUT_DIR = join(import.meta.dir, '..')

/** The instant every fixture starts from: 2026-06-01T00:00:00Z, the date the app's own specs use. */
export const START = Date.UTC(2026, 5, 1)

/** `START` in whole seconds. */
export const NOW_S = Math.floor(START / 1000)

/** Auth secrets the fixtures sign with. Each is at least 32 UTF-16 code units, as the app requires. */
export const SECRETS = {
	primary: 'a'.repeat(32),
	other: 'b'.repeat(32),
	unicode: 'éè\u{1F600}'.repeat(11),
	generated: 'q9Xv3kQe0oZt7nY2LwB8sR1fH6mJ4cDuVgKpTiEaO5x',
} as const

/** The keysets (secret lists, first one signs) the Rust tests rebuild by name. */
export const KEYSETS = {
	primary: [SECRETS.primary],
	other: [SECRETS.other],
	rotated: [SECRETS.other, SECRETS.primary],
	unicode: [SECRETS.unicode, SECRETS.primary],
	generated: [SECRETS.generated],
} as const satisfies Record<string, readonly string[]>

export type Keyset = keyof typeof KEYSETS

export const KEYSET_NAMES: readonly Keyset[] = [
	'primary',
	'other',
	'rotated',
	'unicode',
	'generated',
]

/** A JSON value, as the fixtures carry them. */
export type Json = boolean | number | string | null | readonly Json[] | JsonObject

export interface JsonObject {
	readonly [key: string]: Json
}

/** One clock for every module under test: they all read `Date.now()` unless given their own. */
export const clock = { now: START }

/** Points `Date.now()` at `clock`, starting at `START`. */
export function installClock(): void {
	clock.now = START
	Date.now = (): number => clock.now
}

export function base64url(bytes: Uint8Array): string {
	return bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
}

export function base64urlText(text: string): string {
	return base64url(new TextEncoder().encode(text))
}

export function hmacBase64url(key: string | Uint8Array, input: string): string {
	return new CryptoHasher('sha256', key).update(input).digest('base64url')
}

export function sha256Hex(value: string): string {
	return new CryptoHasher('sha256').update(value).digest('hex')
}

/** The header every fixture starts with. */
export const GENERATED_BY =
	'engine/tests/fixtures/generate.ts (run it to regenerate; never edit by hand)'

/** Writes `engine/tests/fixtures/<name>.json`; `generate.ts` formats it afterwards. */
export async function writeFixture(name: string, json: string): Promise<void> {
	await write(join(OUT_DIR, `${name}.json`), json)
}
