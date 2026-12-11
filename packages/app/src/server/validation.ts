import { lineOf, type, type ArkError, type ArkErrors, type Type } from 'arktype'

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

/** Whether an error rejects a non-integer for a divisor such as `number.integer`'s. */
function rejectsFraction(error: ArkError): boolean {
	return error.code === 'divisor' && !Number.isInteger(error.data)
}

/**
 * Choose which of a path's errors to report. ArkType 3 reports each failed check of an
 * intersection apart, where ArkType 2 reported one error naming them all, so keep its order:
 * a non-integer first, then the minimum, then the maximum, then whichever failed first.
 */
function reportedAtPath(errors: readonly [ArkError, ...ArkError[]]): ArkError {
	return (
		errors.find((error) => rejectsFraction(error)) ??
		errors.find((error) => error.code === 'min') ??
		errors.find((error) => error.code === 'max') ??
		errors[0]
	)
}

/** One error for each path that failed, in the order its first error failed. */
export function reportedIssues(errors: ArkErrors): ArkError[] {
	const byPath = new Map<string, [ArkError, ...ArkError[]]>()

	for (const error of errors.issues) {
		const key = JSON.stringify(error.path.map(String))
		const group = byPath.get(key)

		if (group === undefined) {
			byPath.set(key, [error])
		} else {
			group.push(error)
		}
	}

	return [...byPath.values()].map((group) => reportedAtPath(group))
}

/** The message for the first path that failed. */
export function firstValidationMessage(errors: ArkErrors): string {
	return validationMessage(reportedIssues(errors)[0])
}

/** Format an ArkType validation error using the existing API message conventions. */
// oxlint-disable-next-line eslint/complexity, eslint/max-statements
export function validationMessage(error: ArkError): string {
	// A missing key names itself, even beside a configured message
	if (error.code === 'required') {
		return lineOf(error)
	}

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
		if (rejectsFraction(error)) {
			return 'Invalid input: expected int, received number'
		}

		// oxlint-disable-next-line eslint/require-unicode-regexp
		const divisor = /\d+/.exec(error.expected)?.[0] ?? ''

		return `Invalid number: must be a multiple of ${divisor}`
	}

	// ArkType 3's `message` leaves out the path, which its summary line names
	return lineOf(error)
}
