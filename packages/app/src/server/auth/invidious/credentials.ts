import { config } from '../../config'
import type { User } from '../../user'
import { apiTokens } from './api-tokens'
import { basicAuth } from './basic-cache'
import { parseBasic, sidCookie } from './headers'

export { parseBasic } from './headers'

export function isCompatPath(requested: string, enabled = config.invidiousApi): boolean {
	const pathname =
		requested.length > 1 && requested.endsWith('/') ? requested.slice(0, -1) : requested

	return (
		enabled &&
		(['/login', '/authorize_token', '/videoplayback'].includes(pathname) ||
			['/api/v1/', '/companion/', '/vi/', '/ggpht/', '/sb/', '/api/manifest/'].some((prefix) =>
				pathname.startsWith(prefix),
			))
	)
}

interface Resolvers {
	tokenResolver?: typeof apiTokens.resolve
	basicResolver?: typeof basicAuth.resolve
}

interface CredentialResolution {
	present: boolean
	user: User | null
	apiToken: { id: string; scopes: string[] } | null
	sessionId: null
}

/** `present` distinguishes invalid credentials from a request that may use browser cookies. */
export async function resolveCredentials(
	request: Request,
	clientAddress: string,
	{ tokenResolver = apiTokens.resolve, basicResolver = basicAuth.resolve }: Resolvers = {},
): Promise<CredentialResolution> {
	const authorization = request.headers.get('Authorization') ?? ''
	const bearer = /^Bearer(?:\s|$)/iu.test(authorization)
	const sid = sidCookie(request)

	if (bearer || sid !== null) {
		const result = tokenResolver(bearer ? authorization.slice(6).trim() : (sid ?? ''))

		return {
			present: true,
			user: result?.user ?? null,
			apiToken: result?.apiToken ?? null,
			sessionId: null,
		}
	}

	if (parseBasic(authorization) !== null) {
		return {
			present: true,
			user: await basicResolver(request, clientAddress),
			apiToken: null,
			sessionId: null,
		}
	}

	return { present: false, user: null, apiToken: null, sessionId: null }
}
