// Ts-reset's recommended set, minus `json-parse`: `JSON.parse` returns `JsonValue` below instead of `unknown`.
import '@total-typescript/ts-reset/array-includes'
import '@total-typescript/ts-reset/array-index-of'
import '@total-typescript/ts-reset/fetch'
import '@total-typescript/ts-reset/filter-boolean'
import '@total-typescript/ts-reset/is-array'
import '@total-typescript/ts-reset/map-constructor'
import '@total-typescript/ts-reset/map-has'
import '@total-typescript/ts-reset/promise-catch'
import '@total-typescript/ts-reset/set-has'
import type { JsonValue } from '#/lib/json'

declare global {
	interface JSON {
		/** Without a reviver, `JSON.parse` can only produce JSON values. */
		// oxlint-disable-next-line typescript/method-signature-style -- a method overloads lib's `JSON.parse`; a property would conflict with it
		parse(text: string): JsonValue
	}
}
