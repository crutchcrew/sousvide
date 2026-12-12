import { AstroCookies } from 'astro/dist/core/cookies/index.js'

import { bearerToken, isBearerPath } from '../../../../packages/app/src/server/auth/bearer'
import { isCompatPath } from '../../../../packages/app/src/server/auth/invidious/credentials'
import { parseBasic, sidCookie } from '../../../../packages/app/src/server/auth/invidious/headers'
import { hashApiToken } from '../../../../packages/app/src/server/auth/invidious/token-hash'
import { GENERATED_BY, writeFixture } from './common'

const PATHS = [
	'/',
	'/watch',
	'/player/proxy/videoplayback',
	'/player/DLOQOUWmRpI/airplay/1/x/seg.ts',
	'/img/x.jpg',
	'/avatars/u.webp',
	'/api/library',
	'/api/v1',
	'/api/v1/',
	'/api/v1/videos/x',
	'/api/manifest/dash/id/x',
	'/api/auth/refresh',
	'/videoplayback',
	'/videoplayback/',
	'/vi/x/hqdefault.jpg',
	'/ggpht/x',
	'/sb/i/x/M0.jpg',
	'/companion/x',
	'/login',
	'/login/',
	'/authorize_token',
	'/_image',
	'/playerx',
	'/api',
]

const AUTHORIZATIONS: (string | null)[] = [
	null,
	'',
	'Bearer',
	'Bearer ',
	'Bearer abc',
	'bearer abc',
	'BEARER abc',
	'Bearer  abc  ',
	'Bearer\tabc',
	'Bearer abc def',
	'Bearerabc',
	'Bearer  abc',
	'Bearer abc ',
	'Basic YWxpY2U6c2VjcmV0',
	'Basic YWxpY2U6c2VjcmV0=',
	'basic   YWxpY2U6c2VjcmV0',
	'Basic YWxpY2Vfbm9jb2xvbg==',
	'Basic !!!',
	'Bearer svt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
	' Bearer abc',
	'Token abc',
]

const COOKIES: (string | null)[] = [
	null,
	'',
	'at=abc',
	'at=abc; rt=def',
	' at = abc ; rt=def',
	'at=first; at=second',
	'at="quoted"',
	'at=a%20b',
	'at=a%2',
	'at=%E2%9C%93',
	'at=%FF',
	'foo; at=abc',
	'foo;at=abc',
	'=x; at=abc',
	'at=',
	'at=; at=late',
	'__Host-at=secure; at=plain',
	'AT=upper',
	'session=legacy',
	'session=',
	'x=1;;at=abc',
	'a=b=c; at=d=e',
	'SID=sid-value',
	'foo=1; SID=a; SID=b',
	'sid=lower',
	'xSID=no',
	'a=1;  SID=spaced',
	'SID=',
	'at=\ttabbed\t',
]

/** Astro's cookie parser warns about cookies it can't decode; the fixture records what it returns instead. */
function ignoreWarning(): void {
	// Nothing to do: the parsed value is the result.
}

/** How a request names its credentials: bearer headers, paths, Basic, the SID cookie and Astro's cookie parsing. */
export async function identityFixtures(): Promise<void> {
	const paths = PATHS.map((path) => ({
		path,
		isBearerPath: isBearerPath(path),
		isCompatPath: isCompatPath(path, true),
		isCompatPathDisabled: isCompatPath(path, false),
	}))

	const authorizations = AUTHORIZATIONS.map((authorization) => {
		const request = new Request('https://tube.example/', {
			headers: authorization === null ? {} : { authorization },
		})

		const basic = parseBasic(authorization)

		return {
			authorization,
			bearerToken: bearerToken(request),
			compatBearer: /^Bearer(?:\s|$)/iu.test(authorization ?? ''),
			compatToken: (authorization ?? '').slice(6).trim(),
			basic,
		}
	})

	const cookies = COOKIES.map((cookie) => {
		const request = new Request('https://tube.example/', {
			headers: cookie === null ? {} : { cookie },
		})

		const jar = new AstroCookies(request, { warn: ignoreWarning })

		return {
			cookie,
			at: jar.get('at')?.value ?? null,
			rt: jar.get('rt')?.value ?? null,
			hostAt: jar.get('__Host-at')?.value ?? null,
			hasSession: jar.has('session'),
			sid: sidCookie(request),
		}
	})

	const apiTokens = ['svt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'svt_x', 'abc'].map(
		(token) => ({
			token,
			hash: hashApiToken(token),
		}),
	)

	await writeFixture(
		'identity',
		JSON.stringify(
			{ generatedBy: GENERATED_BY, paths, authorizations, cookies, apiTokens },
			null,
			'\t',
		),
	)
}
