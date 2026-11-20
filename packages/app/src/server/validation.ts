import { type, type ArkError, type Type } from 'arktype'

/** Build a string enum schema with a compatible invalid-option message. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function enumType<const Values extends readonly [string, ...string[]]>(values: Values) {
	const options = values.map((value) => JSON.stringify(value)).join('|')
	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const schema = type.enumerated(...values) as Type<Values[number]>

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	return (schema.configure as (config: { message: string }) => Type<Values[number]>)({
		message: `Invalid option: expected one of ${options}`,
	})
}

/** Format an ArkType validation error using the existing API message conventions. */
// oxlint-disable-next-line eslint/complexity, eslint/max-statements
export function validationMessage(error: ArkError): string {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	if (typeof error.meta?.message === 'string') {
		return error.meta.message
	}

	if (error.code === 'domain') {
		if (error.expected === 'an integer') {
			return 'Invalid input: expected int, received number'
		}

		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp, typescript/no-unnecessary-condition
		const expected = error.expected?.replace(/^(a|an) /, '') ?? 'valid input'
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp, typescript/no-unnecessary-condition
		const received = error.actual?.replace(/^(a|an) /, '') ?? 'unknown'

		return `Invalid input: expected ${expected}, received ${received}`
	}

	if (error.code === 'min') {
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const minimum = /-?\d+(?:\.\d+)?/.exec(error.expected)?.[0] ?? '0'

		return `Too small: expected number to be >=${minimum}`
	}

	if (error.code === 'max') {
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const maximum = /-?\d+(?:\.\d+)?/.exec(error.expected)?.[0] ?? '0'

		return `Too big: expected number to be <=${maximum}`
	}

	if (error.code === 'predicate') {
		if (error.expected === 'a URL string') {
			return 'Invalid URL'
		}

		// oxlint-disable-next-line typescript/no-unnecessary-condition
		return error.expected ?? 'Invalid input'
	}

	if (error.code === 'union') {
		return 'Invalid input'
	}

	if (error.code === 'pattern') {
		if (error.expected === 'a URL string') {
			return 'Invalid URL'
		}

		if (error.expected === 'an IPv4 address') {
			return 'Invalid IPv4 address'
		}

		if (error.expected === 'an IPv6 address') {
			return 'Invalid IPv6 address'
		}
	}

	if (error.code === 'minLength' || error.code === 'maxLength') {
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const length = /\d+/.exec(error.expected)?.[0] ?? '1'
		const tooSmall = error.code === 'minLength'

		return `Too ${tooSmall ? 'small' : 'big'}: expected string to have ${tooSmall ? '>=' : '<='}${length} characters`
	}

	if (error.code === 'divisor') {
		if (!Number.isInteger(Number(error.actual))) {
			return 'Invalid input: expected int, received number'
		}

		// oxlint-disable-next-line eslint/require-unicode-regexp
		const divisor = /\d+/.exec(error.expected)?.[0] ?? ''

		return `Invalid number: must be a multiple of ${divisor}`
	}

	if (error.code === 'intersection') {
		const actual = Number(error.actual)
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		const expectsInteger = error.expected?.includes('integer') ?? false
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		const divisor = /multiple of (\d+)/.exec(error.expected)?.[1]

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (!Number.isInteger(actual) && (expectsInteger || divisor)) {
			return 'Invalid input: expected int, received number'
		}

		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		const minimum = /at least (\d+)/.exec(error.expected)?.[1]

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (minimum && actual < Number(minimum)) {
			return `Too small: expected number to be >=${minimum}`
		}

		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		const maximum = /at most (\d+)/.exec(error.expected)?.[1]

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (maximum && actual > Number(maximum)) {
			return `Too big: expected number to be <=${maximum}`
		}

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (divisor) {
			return `Invalid number: must be a multiple of ${divisor}`
		}
	}

	return error.message
}
