import { lineOf, type, type ArkError, type ArkErrors, type Type } from 'arktype'

const INTEGER_MESSAGE = 'Invalid input: expected int, received number'

/** Build a string enum schema with a compatible invalid-option message. */
export function enumType<const Value extends string>(
	values: readonly [Value, ...Value[]],
): Type<Value>
export function enumType(values: readonly [string, ...string[]]): Type<string> {
	const options = values.map((value) => JSON.stringify(value)).join('|')

	return type
		.enumerated(...values)
		.configure({ message: `Invalid option: expected one of ${options}` })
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

/** The message for a number that's the wrong type, out of range or not a multiple. */
function numberMessage(error: ArkError): string | undefined {
	if (error.code === 'domain') {
		if (error.expected === 'an integer') {
			return INTEGER_MESSAGE
		}

		return `Invalid input: expected ${error.domain}, received ${error.actual.replace(/^an? /u, '')}`
	}

	if (error.code === 'min') {
		return `Too small: expected number to be >=${error.rule}`
	}

	if (error.code === 'max') {
		return `Too big: expected number to be <=${error.rule}`
	}

	if (error.code === 'divisor') {
		return rejectsFraction(error)
			? INTEGER_MESSAGE
			: `Invalid number: must be a multiple of ${error.rule}`
	}

	return undefined
}

const PATTERN_MESSAGES: ReadonlyMap<string, string> = new Map([
	['a URL string', 'Invalid URL'],
	['an IPv4 address', 'Invalid IPv4 address'],
	['an IPv6 address', 'Invalid IPv6 address'],
])

/** The message for a string of the wrong pattern or length, or a value a predicate rejects. */
function constraintMessage(error: ArkError): string | undefined {
	if (error.code === 'predicate') {
		return error.expected === 'a URL string' ? 'Invalid URL' : error.expected
	}

	if (error.code === 'union') {
		return 'Invalid input'
	}

	if (error.code === 'pattern') {
		return PATTERN_MESSAGES.get(error.expected)
	}

	if (error.code === 'minLength') {
		return `Too small: expected string to have >=${error.rule} characters`
	}

	if (error.code === 'maxLength') {
		return `Too big: expected string to have <=${error.rule} characters`
	}

	return undefined
}

/** Format an ArkType validation error using the existing API message conventions. */
export function validationMessage(error: ArkError): string {
	// A missing key names itself, even beside a configured message
	if (error.code === 'required') {
		return lineOf(error)
	}

	// A configured message is its error's whole message
	if (error.meta?.message !== undefined) {
		return error.message
	}

	// ArkType 3's `message` leaves out the path, which its summary line names
	return numberMessage(error) ?? constraintMessage(error) ?? lineOf(error)
}
