import { type, type Type } from 'arktype'

import { firstValidationMessage } from '../../validation'

export function assertContract<Schema extends Type>(
	schema: Schema,
	value: unknown,
): asserts value is Schema['infer'] {
	const result = schema(value)

	if (result instanceof type.errors) {
		throw new TypeError(firstValidationMessage(result))
	}
}
