import { formString } from '#/server/auth'
import { attemptSignIn, signInIpRetry } from '#/server/auth/attempt'
import { apiTokens } from '#/server/auth/invidious/api-tokens'
import { summarizeUserAgent } from '#/server/auth/tokens'
import { config } from '#/server/config'
import { HttpError, readFormCapped } from '#/server/http'
import { invidiousRoute } from '#/server/invidious/http'
import type { User } from '#/server/user'

interface Options {
	attempt?: typeof attemptSignIn
	issue?: typeof apiTokens.issue
	ipRetry?: typeof signInIpRetry
	https?: boolean
}

interface LoginContext {
	request: Request
	clientAddress: string
	locals: { user: User | null }
}

function rateLimited(retryAfter: number): Response {
	return new Response('Too many requests', {
		status: 429,
		headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
	})
}

export function createLogin({
	attempt = attemptSignIn,
	issue = apiTokens.issue,
	ipRetry = signInIpRetry,
	https = config.https,
}: Options = {}): (
	ctx: LoginContext,
	enabled?: boolean,
	publicMode?: boolean,
) => Promise<Response> {
	return invidiousRoute(
		{ access: 'open' },
		async ({
			request,
			clientAddress,
		}: {
			request: Request
			clientAddress: string
			locals: { user: User | null }
		}) => {
			const retry = ipRetry(request, clientAddress)

			if (retry !== null) {
				return rateLimited(retry)
			}

			const form = await readFormCapped(request, 16 * 1024)

			if (formString(form, 'action') === 'register') {
				throw new HttpError(400, 'BAD_REQUEST', 'Registration is not supported')
			}

			const result = await attempt({
				request,
				clientAddress,
				username: formString(form, 'email'),
				password: formString(form, 'password'),
				ipChecked: true,
			})

			if (result.status === 'limited') {
				return rateLimited(result.retryAfter)
			}

			if (result.status === 'busy') {
				return new Response('Server busy', {
					status: 503,
					headers: { 'Retry-After': String(result.retryAfter), 'Cache-Control': 'no-store' },
				})
			}

			if (result.status === 'invalid') {
				return new Response('Wrong username or password', {
					status: 401,
					headers: { 'Cache-Control': 'no-store' },
				})
			}

			const label = `${summarizeUserAgent(request.headers.get('user-agent')) ?? 'Unknown app'} (sign-in)`
			const { token } = issue(result.user.id, [':*'], { label })

			return new Response(null, {
				status: 302,
				headers: {
					Location: '/',
					'Cache-Control': 'no-store',
					'Set-Cookie': `SID=${token}; Path=/; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}; Max-Age=63072000`,
				},
			})
		},
	)
}

export const POST = createLogin()
