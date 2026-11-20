import { noStore } from './app-session-response'
import { bearerToken, isBearerPath } from './bearer'

/*
 * The app tells "sign in" from "refresh your token" by the challenge: a bearer that was sent and failed
 * (expired, revoked, unknown user) is `invalid_token`. A caller without a user who sent a bearer header
 * on a bearer path was rejected by the middleware.
 */
export function bearerChallenge(request: Request, pathname: string, signedIn = false): string {
	const rejected = !signedIn && isBearerPath(pathname) && bearerToken(request) !== null

	return rejected ? 'Bearer realm="sousvide", error="invalid_token"' : 'Bearer realm="sousvide"'
}

/** The 401 an anonymous `/api/*` request gets on a private instance. */
export function apiUnauthenticated(request: Request, url: URL): Response {
	return noStore(
		Response.json(
			{ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } },
			{ status: 401, headers: { 'WWW-Authenticate': bearerChallenge(request, url.pathname) } },
		),
	)
}

/*
 * Whether an anonymous denial of `pathname` carries the challenge: the API, image and player routes
 * native clients fetch with their bearer token.
 */
export function needsChallenge(pathname: string): boolean {
	return pathname.startsWith('/api/') || isBearerPath(pathname)
}
