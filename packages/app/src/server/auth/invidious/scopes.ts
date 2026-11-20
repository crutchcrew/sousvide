import { HttpError } from '../../http'

const METHODS = ['GET', 'POST', 'PUT', 'HEAD', 'DELETE', 'PATCH', 'OPTIONS']

/** Port of upstream helpers/tokens.cr at 57cc097, including empty subset methods. */
export function scopeIncludesScope(scope: string, subset: string): boolean {
	const [methods, endpoint] = scope.split(':')
	const [subsetMethods, subsetEndpoint] = subset.split(':')
	const allowed = methods.toUpperCase().split(';').filter(Boolean)
	const requested = subsetMethods.toUpperCase().split(';')
	const accepted = allowed.length === 0 ? METHODS : allowed
	const target = subsetEndpoint.toLowerCase()
	const pattern = endpoint.toLowerCase()

	return (
		new Set(requested).size === requested.length &&
		requested.every((method) => accepted.includes(method)) &&
		(pattern.endsWith('*') ? target.startsWith(pattern.slice(0, -1)) : target === pattern)
	)
}

export function parseScopes(value: string): string[] {
	const scopes = value.split(',')

	if (
		scopes.length > 20 ||
		scopes.some((scope) => !/^[A-Za-z;]*:[a-z0-9_/*-]{1,64}$/u.test(scope))
	) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid scopes')
	}

	return scopes
}
