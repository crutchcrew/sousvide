import shaka from '@crutchcrew/shaka'
import * as v from 'valibot'

const shakaMessage = v.object({ data: v.tupleWithRest([v.string()], v.unknown()) })

export function asMap<K, V>(object: Record<string, V>): Map<K, V> {
	const map = new Map<K, V>()

	for (const key of Object.keys(object)) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		map.set(key as K, object[key])
	}

	return map
}

export function headersToGenericObject(headers: Headers): Record<string, string> {
	const headersObj: Record<string, string> = {}
	headers.forEach((value, key) => {
		// Since Edge incorrectly returns the header with a leading new line
		// character ('\n'), we trim the header here.
		headersObj[key.trim()] = value
	})

	// oxlint-disable-next-line anti-slop/no-known-value-widening
	return headersObj
}

// oxlint-disable-next-line eslint/max-params
export function makeResponse(
	headers: Record<string, string>,
	data: BufferSource,
	status: number,
	uri: string,
	responseURL: string,
	request: shaka.extern.Request,
	requestType: shaka.net.NetworkingEngine.RequestType,
): shaka.extern.Response & { originalRequest: shaka.extern.Request } {
	if (status >= 200 && status <= 299 && status !== 202) {
		return {
			uri: responseURL || uri,
			originalUri: uri,
			data,
			status,
			headers,
			originalRequest: request,
			fromCache: Boolean(headers['x-shaka-from-cache']),
		}
	}

	let responseText: string | null = null

	try {
		responseText = shaka.util.StringUtils.fromBytesAutoDetect(data)
	} catch {
		/* No-op */
	}

	const severity =
		status === 401 || status === 403
			? shaka.util.Error.Severity.CRITICAL
			: shaka.util.Error.Severity.RECOVERABLE

	throw new shaka.util.Error(
		severity,
		shaka.util.Error.Category.NETWORK,
		shaka.util.Error.Code.BAD_HTTP_STATUS,
		uri,
		status,
		responseText,
		headers,
		requestType,
		responseURL || uri,
	)
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types, typescript/no-explicit-any, anti-slop/no-unsafe-dictionary-type
export function createRecoverableError(message: string, info?: Record<string, any>) {
	return new shaka.util.Error(
		shaka.util.Error.Severity.RECOVERABLE,
		shaka.util.Error.Category.NETWORK,
		shaka.util.Error.Code.HTTP_ERROR,
		message,
		{ info },
	)
}

export function requestErrorMessage(cause: unknown): string | undefined {
	if (cause instanceof shaka.util.Error) {
		const parsed = v.safeParse(shakaMessage, cause)

		return parsed.success ? parsed.output.data[0] : undefined
	}

	return cause instanceof Error ? cause.message : undefined
}

/** Request-filter errors become critical in Shaka; defer this one to the scheme plugin. */
export class ActiveFormatsUnavailableError extends shaka.util.Error {
	public name = 'ActiveFormatsUnavailableError'

	public constructor() {
		super(
			shaka.util.Error.Severity.RECOVERABLE,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.HTTP_ERROR,
			'No active SABR formats',
		)
	}
}

/** Matches googlevideo media URLs as googlevideo 4's `isGoogleVideoURL` did; googlevideo 5 dropped it. */
export function isGoogleVideoUrl(url: string): boolean {
	if (url.startsWith('sabr://')) {
		return true
	}

	const [path = '', query = ''] = url.split('?')

	if (path.endsWith('/videoplayback')) {
		const params = new URLSearchParams(query)

		return (
			params.get('source') === 'youtube' ||
			params.has('sabr') ||
			params.has('lsig') ||
			params.has('expire')
		)
	}

	// Live and post-live URLs carry their parameters as path segments.
	if (path.includes('/videoplayback/')) {
		const segments = path.split('/')

		return ['videoplayback', 'sabr', 'lsig', 'expire'].some((segment) => segments.includes(segment))
	}

	return false
}
