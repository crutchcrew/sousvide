/* What an area's differential script is made of. See bench/README.md, "Contract runs". */
import type { Contract } from './contract'
import type { Credentials } from './users'

/** The instance's access mode, `SOUSVIDE_ACCESS`. A run boots both stacks once per profile. */
export type Profile = 'private' | 'public'

/**
 * Who a step is. A user credential goes in the access cookie (`at=`) unless `bearer` is set;
 * `invidious` is always `Authorization: Bearer svt_…`; `garbage` is a malformed bearer token.
 */
export type As = keyof Credentials | 'anonymous' | 'garbage'

/** A JSON value. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

/** The profiles, in the order a run takes them. */
export const PROFILES: readonly Profile[] = ['private', 'public']

export function isProfile(value: string): value is Profile {
	return value === 'private' || value === 'public'
}

export interface Step {
	/** Unique within the script; reports name it. */
	name: string
	/** `GET` by default. */
	method?: string
	/** Path and query. */
	path: string
	/** `alice` by default. */
	as?: As
	/** Send the user's access token as `Authorization: Bearer` instead of a cookie. */
	bearer?: boolean
	/**
	 * Headers on top of the defaults (`Accept-Encoding: gzip`, and on a non-GET an `Origin` of the
	 * instance). `null` removes a default, e.g. `{ origin: null }` for a CSRF failure.
	 */
	headers?: Record<string, string | null>
	/** A body sent as is. */
	text?: string
	/** A body sent as JSON, with `Content-Type: application/json`. */
	json?: Json
	/** Sends the same request this many times (limit hits), comparing every answer. */
	repeat?: number
	/** The profiles the step runs in; all of them by default. */
	profiles?: Profile[]
	/**
	 * The response's contract (`contract(schema)` with an Invidious schema from
	 * `server/invidious/contracts/`): the engine's JSON body must satisfy it, on top of matching Bun's.
	 */
	contract?: Contract
}

export interface Script {
	/** The `api:<area>` feature the script covers; the engine stack serves it, the TS stack doesn't. */
	area: string
	/** SQL run on the seeded database before the stacks start, for rows the steps need. */
	setup?: string[]
	/**
	 * Values each stack makes up on its own (random ids), as global patterns: their matches in
	 * answers and rows compare as `<volatile>`. Keep them narrow; whatever matches is not compared.
	 */
	volatile?: RegExp[]
	steps: Step[]
}
