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

/**
 * Whether a scope covers `subset`, an export: only one that names `export/`, such as
 * `GET:export/invidious` or `GET:export/*`. Upstream lets `:*` cover its export too, but here the
 * file has data no other route answers, and users approved full access without being told of it.
 */
export function scopeCoversExport(scope: string, subset: string): boolean {
	const [, endpoint] = scope.split(':')

	return endpoint.toLowerCase().startsWith('export/') && scopeIncludesScope(scope, subset)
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
