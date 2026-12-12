// oxlint-disable eslint/max-lines -- One schema and the config derived from it; splitting them would scatter the list of settings

import { env } from 'bun'
import { dirname, join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { AISLIST_CSV_URL } from '@sousvide/aislist/constants'
import { type } from 'arktype'

import { renamedSettingsMessage } from './config-renamed'
import { reportedIssues, validationMessage } from './validation'

// oxlint-disable-next-line eslint/func-style
const commaSeparated = (value: string): string[] =>
	value
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean)

const DEFAULT_SPONSORBLOCK_URL = 'https://sponsor.ajay.app'

const DEFAULT_YOUTUBE_DISLIKES_URL = 'https://returnyoutubedislikeapi.com'

const ipv4 = type('string.ip.v4')

const ipv6 = type('string.ip.v6').narrow((value) => !value.includes('%'))

const cidrv4 = type('string').narrow((value) => {
	const [address, prefix, ...extra] = value.split('/')

	return (
		extra.length === 0 &&
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		prefix !== undefined &&
		ipv4.allows(address) &&
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		/^(0|[1-9][0-9]*)$/.test(prefix) &&
		Number(prefix) <= 32
	)
})

const cidrv6 = type('string').narrow((value) => {
	const [address, prefix, ...extra] = value.split('/')

	return (
		extra.length === 0 &&
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		prefix !== undefined &&
		ipv6.allows(address) &&
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		/^(0|[1-9][0-9]*)$/.test(prefix) &&
		Number(prefix) <= 128
	)
})

const trustedProxy = type('string').narrow(
	(value, ctx) =>
		ipv4.allows(value) ||
		ipv6.allows(value) ||
		cidrv4.allows(value) ||
		cidrv6.allows(value) ||
		ctx.mustBe('Invalid input'),
)

const path = type('string >= 1').narrow(
	(value, ctx) => !value.includes('\0') || ctx.mustBe('Must not contain NUL'),
)

/* The base the lookup path is appended to, so it must be a plain http(s) URL. */
const serviceBaseUrl = type('string.url').narrow((value, ctx) => {
	const url = new URL(value)

	return (
		((url.protocol === 'http:' || url.protocol === 'https:') &&
			url.search === '' &&
			url.hash === '') ||
		ctx.mustBe('an http(s) URL without a query or fragment')
	)
})

const httpUrl = type('string.url').narrow((value, ctx) => {
	const url = new URL(value)

	return (
		(['http:', 'https:'].includes(url.protocol) &&
			value.startsWith(`${url.protocol}//`) &&
			url.hostname !== '' &&
			url.username === '' &&
			url.password === '' &&
			url.hash === '') ||
		ctx.mustBe('an absolute http(s) URL without credentials or a fragment')
	)
})

const youtubeProxyUrl = httpUrl.narrow(
	(value, ctx) =>
		new URL(value).protocol === 'http:' || ctx.mustBe('an absolute http:// proxy URL'),
)

const commaSeparatedType = type('string').pipe(commaSeparated)

const authSecrets = commaSeparatedType.to(type('string >= 32').array()).default('')

const trustedProxies = commaSeparatedType.to(trustedProxy.array()).default('')

export const configSchema = type({
	SOUSVIDE_DATABASE_PATH: path.default('sousvide.db'),
	SOUSVIDE_MIGRATIONS_PATH: path.default('src/db/migrations'),
	SOUSVIDE_DATA_DIR: type('string').optional(),
	SOUSVIDE_BACKUP_DIR: type('string').optional(),
	SOUSVIDE_IMAGE_CACHE_DIR: type('string').optional(),
	SOUSVIDE_IMAGE_CACHE_BYTES: type('string.integer.parse')
		.to('number.integer > 0')
		.default('536870912'),
	SOUSVIDE_PUBLIC_ORIGIN: type('string.url').optional(),
	SOUSVIDE_HOST: type('string >= 1').optional(),
	SOUSVIDE_PORT: type('string.integer.parse').to('1 <= number.integer <= 65535').optional(),
	SOUSVIDE_AUTH_SECRETS: authSecrets,
	SOUSVIDE_ACCESS: type
		.enumerated('public', 'private')
		.configure({
			message: 'Invalid option: expected one of "public"|"private"',
		})
		.default('private'),
	SOUSVIDE_REGISTRATION: type
		.enumerated('open', 'invite', 'closed')
		.configure({
			message: 'Invalid option: expected one of "open"|"invite"|"closed"',
		})
		.default('invite'),
	SOUSVIDE_ENABLE_INVIDIOUS_API: type
		.enumerated('on', 'off')
		.configure({ message: 'Invalid option: expected one of "on"|"off"' })
		.default('off'),
	SOUSVIDE_ENABLE_AISLIST: type
		.enumerated('on', 'off')
		.configure({ message: 'Invalid option: expected one of "on"|"off"' })
		.default('on'),
	SOUSVIDE_AISLIST_URL: type('string.url').default(AISLIST_CSV_URL),
	SOUSVIDE_TRUST_PROXY: trustedProxies,
	SOUSVIDE_YOUTUBE_PROXY: youtubeProxyUrl.optional(),
	SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL: httpUrl.optional(),
	SOUSVIDE_PROXY_DAILY_BYTES: type('string.integer.parse')
		.to('number.integer > 0')
		.default('53687091200'),
	SOUSVIDE_PASSWORD_CONCURRENCY: type('string.integer.parse').to('number.integer > 0').default('2'),
	SOUSVIDE_METRICS_TOKEN: type('string >= 32').optional(),
	SOUSVIDE_CANARY_WEBHOOK_URL: type('string.url').optional(),
	// An empty value turns SponsorBlock off, so it survives the empty-means-unset filter below.
	SOUSVIDE_SPONSORBLOCK_URL: serviceBaseUrl.or("''").default(DEFAULT_SPONSORBLOCK_URL),
	SOUSVIDE_YOUTUBE_DISLIKES_ENABLED: type
		.enumerated('true', 'false')
		.configure({ message: 'Invalid option: expected one of "true"|"false"' })
		.default('true'),
	SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE: serviceBaseUrl.optional(),
	SOUSVIDE_PUBLIC_DOCS: type
		.enumerated('true', 'false')
		.configure({ message: 'Invalid option: expected one of "true"|"false"' })
		.default('false'),
	SOUSVIDE_HSTS: type
		.enumerated('on', 'off')
		.configure({ message: 'Invalid option: expected one of "on"|"off"' })
		.default('on'),
	SOUSVIDE_HSTS_MAX_AGE: type('string.integer.parse').to('number >= 0').default('31536000'),
	SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS: type
		.enumerated('true', 'false')
		.configure({ message: 'Invalid option: expected one of "true"|"false"' })
		.default('false'),
	SOUSVIDE_HTTP_REDIRECT_PORT: type('string.integer.parse')
		.to('1 <= number.integer <= 65535')
		.optional(),
	SOUSVIDE_TLS_CERT_PATH: path.optional(),
	SOUSVIDE_TLS_KEY_PATH: path.optional(),
})
	.narrow(
		(value, ctx) =>
			(value.SOUSVIDE_TLS_CERT_PATH === undefined) ===
				(value.SOUSVIDE_TLS_KEY_PATH === undefined) ||
			ctx.reject({
				expected: 'SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH set together or not at all',
				path: [
					value.SOUSVIDE_TLS_CERT_PATH === undefined
						? 'SOUSVIDE_TLS_KEY_PATH'
						: 'SOUSVIDE_TLS_CERT_PATH',
				],
			}),
	)
	.narrow(
		(value, ctx) =>
			value.SOUSVIDE_HTTP_REDIRECT_PORT === undefined ||
			value.SOUSVIDE_TLS_CERT_PATH !== undefined ||
			ctx.reject({
				expected: 'SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH to be set',
				path: ['SOUSVIDE_HTTP_REDIRECT_PORT'],
			}),
	)
	.narrow(
		(value, ctx) =>
			value.SOUSVIDE_HTTP_REDIRECT_PORT === undefined ||
			(value.SOUSVIDE_PUBLIC_ORIGIN !== undefined &&
				new URL(value.SOUSVIDE_PUBLIC_ORIGIN).protocol === 'https:') ||
			ctx.reject({
				expected: 'SOUSVIDE_PUBLIC_ORIGIN to be set with an https: protocol',
				path: ['SOUSVIDE_HTTP_REDIRECT_PORT'],
			}),
	)
	/*
	 * Without SOUSVIDE_PORT the server listens on a PORT set for the Node adapter, which this schema
	 * doesn't read, or on 7676: `src/start.ts` compares the redirect port with that one instead.
	 */
	.narrow(
		(value, ctx) =>
			value.SOUSVIDE_HTTP_REDIRECT_PORT === undefined ||
			value.SOUSVIDE_PORT === undefined ||
			value.SOUSVIDE_HTTP_REDIRECT_PORT !== value.SOUSVIDE_PORT ||
			ctx.reject({
				expected: 'SOUSVIDE_HTTP_REDIRECT_PORT to differ from SOUSVIDE_PORT',
				path: ['SOUSVIDE_HTTP_REDIRECT_PORT'],
			}),
	)
	.narrow(
		(value, ctx) =>
			value.SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL === undefined ||
			value.SOUSVIDE_YOUTUBE_PROXY !== undefined ||
			ctx.reject({
				expected: 'SOUSVIDE_YOUTUBE_PROXY to be set',
				path: ['SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL'],
			}),
	)
	.onUndeclaredKey('delete')

/*
 * Empty values count as unset, as they did before this module (`SOUSVIDE_BACKUP_DIR=` in a compose
 * file means "default"), except the SponsorBlock URL, where empty means off: an old empty
 * `SPONSORBLOCK_URL` must still reach the rename check instead of turning SponsorBlock back on.
 */
export function environmentSnapshot(
	source: Record<string, string | undefined>,
): Record<string, string | undefined> {
	return Object.fromEntries(
		Object.entries(source).filter(
			([key, value]) =>
				(value !== '' || key === 'SOUSVIDE_SPONSORBLOCK_URL' || key === 'SPONSORBLOCK_URL') &&
				!kubernetesServiceLink(key, value),
		),
	)
}

/*
 * Kubernetes gives every pod `<SERVICE>_PORT=tcp://<address>:<port>` for each Service in its
 * namespace, so a Service named `sousvide` sets SOUSVIDE_PORT. That is an address, not this setting.
 */
function kubernetesServiceLink(key: string, value: string | undefined): boolean {
	return key === 'SOUSVIDE_PORT' && value !== undefined && /^(?:tcp|udp|sctp):\/\//u.test(value)
}

// Capture the environment once; runtime consumers only see the validated snapshot
const environment = environmentSnapshot(env)

export function parseConfig(
	// oxlint-disable-next-line eslint/no-shadow
	environment: Record<string, string | undefined>,
): typeof configSchema.infer {
	// An instance upgraded without renaming its settings would silently fall back to the defaults
	const renamed = renamedSettingsMessage(environment)

	if (renamed !== null) {
		if (environment.NODE_ENV === 'production') {
			throw new Error(renamed)
		}

		invariant.warn(renamed)
	}

	const result = configSchema({ ...environment })

	if (!(result instanceof type.errors)) {
		return result
	}

	const message = `Invalid configuration:\n${reportedIssues(result)
		.map((issue) => `${issue.path.join('.')}: ${validationMessage(issue)}`)
		.join('\n')}`

	if (environment.NODE_ENV === 'production') {
		throw new Error(message)
	}

	invariant.warn(message)
	// ArkType defaults apply to missing properties, not invalid values. Revalidate a fresh
	// snapshot without invalid variables so defaults and CSV morphs stay owned by the schema.
	const invalidKeys = new Set(result.issues.map((issue) => String(issue.path[0])))

	return configSchema.assert(
		Object.fromEntries(Object.entries(environment).filter(([key]) => !invalidKeys.has(key))),
	)
}

const values = parseConfig(environment)

const dbDirectory = dirname(values.SOUSVIDE_DATABASE_PATH)

const tls =
	values.SOUSVIDE_TLS_CERT_PATH !== undefined &&
	values.SOUSVIDE_TLS_CERT_PATH !== '' &&
	values.SOUSVIDE_TLS_KEY_PATH !== undefined &&
	values.SOUSVIDE_TLS_KEY_PATH !== ''
		? Object.freeze({
				certPath: values.SOUSVIDE_TLS_CERT_PATH,
				keyPath: values.SOUSVIDE_TLS_KEY_PATH,
			})
		: undefined

// The site is HTTPS when this process serves TLS, or when the public origin (behind a proxy) is https.
const https =
	tls !== undefined ||
	(values.SOUSVIDE_PUBLIC_ORIGIN !== undefined &&
		new URL(values.SOUSVIDE_PUBLIC_ORIGIN).protocol === 'https:')

export const config = Object.freeze({
	databasePath: values.SOUSVIDE_DATABASE_PATH,
	migrationsPath: values.SOUSVIDE_MIGRATIONS_PATH,
	dataDir: values.SOUSVIDE_DATA_DIR ?? dbDirectory,
	backupDir: values.SOUSVIDE_BACKUP_DIR ?? join(dbDirectory, 'backups'),
	imageCacheDir:
		values.SOUSVIDE_IMAGE_CACHE_DIR ?? join(values.SOUSVIDE_DATA_DIR ?? dbDirectory, 'image-cache'),
	imageCacheBytes: values.SOUSVIDE_IMAGE_CACHE_BYTES,
	publicOrigin: values.SOUSVIDE_PUBLIC_ORIGIN,
	authSecrets: Object.freeze(values.SOUSVIDE_AUTH_SECRETS),
	sousvideAccess: values.SOUSVIDE_ACCESS,
	public: values.SOUSVIDE_ACCESS === 'public',
	sousvideRegistration: values.SOUSVIDE_REGISTRATION,
	invidiousApi: values.SOUSVIDE_ENABLE_INVIDIOUS_API === 'on',
	// Keeps channels on the AiSList out of recommendations; the list is downloaded from `aislistUrl`.
	aislist: values.SOUSVIDE_ENABLE_AISLIST === 'on',
	aislistUrl: values.SOUSVIDE_AISLIST_URL,
	// Documentation at /docs is for admins unless this opens it to everyone, signed-out visitors included.
	publicDocs: values.SOUSVIDE_PUBLIC_DOCS === 'true',
	trustProxy: Object.freeze(values.SOUSVIDE_TRUST_PROXY),
	proxyDailyBytes: values.SOUSVIDE_PROXY_DAILY_BYTES,
	youtubeProxy: values.SOUSVIDE_YOUTUBE_PROXY,
	youtubeProxyRotateUrl: values.SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL,
	passwordConcurrency: values.SOUSVIDE_PASSWORD_CONCURRENCY,
	metricsToken: values.SOUSVIDE_METRICS_TOKEN,
	canaryWebhookUrl: values.SOUSVIDE_CANARY_WEBHOOK_URL,
	// Empty when the instance turns SponsorBlock off; otherwise the base URL without a trailing slash.
	sponsorblockUrl: values.SOUSVIDE_SPONSORBLOCK_URL.replace(/\/+$/u, ''),
	youtubeDislikesEnabled: values.SOUSVIDE_YOUTUBE_DISLIKES_ENABLED === 'true',
	// The override or the default source, without a trailing slash.
	youtubeDislikesUrl: (
		values.SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE ?? DEFAULT_YOUTUBE_DISLIKES_URL
	).replace(/\/+$/u, ''),
	// Both paths or neither (validated above). `src/start.ts` checks they are readable at boot.
	tls,
	httpRedirectPort: values.SOUSVIDE_HTTP_REDIRECT_PORT,
	// The address and port to listen on; `src/start.ts` hands them to the Node adapter as HOST and PORT
	host: values.SOUSVIDE_HOST,
	port: values.SOUSVIDE_PORT,
	https,
	// Strict-Transport-Security value, or undefined off HTTPS or when a proxy already sends it.
	hsts:
		https && values.SOUSVIDE_HSTS === 'on'
			? `max-age=${values.SOUSVIDE_HSTS_MAX_AGE}${values.SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS === 'true' ? '; includeSubDomains' : ''}`
			: undefined,
})
