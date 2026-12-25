// oxlint-disable eslint/max-lines -- One schema and the config derived from it; splitting them would scatter the list of settings

import { env } from 'bun'
import { Buffer } from 'node:buffer'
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

const DEFAULT_DEARROW_URL = 'https://sponsor.ajay.app'

const DEFAULT_DEARROW_THUMBNAIL_URL = 'https://dearrow-thumb.ajay.app'

const DEFAULT_YOUTUBE_DISLIKES_URL = 'https://returnyoutubedislikeapi.com'

const ipv4 = type('string.ip.v4')

const ipv6 = type('string.ip.v6').narrow((value) => !value.includes('%'))

const cidrv4 = type('string').narrow((value) => {
	const parts = value.split('/')
	const [address, prefix] = parts

	return (
		parts.length === 2 &&
		ipv4.allows(address) &&
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		/^(0|[1-9][0-9]*)$/.test(prefix) &&
		Number(prefix) <= 32
	)
})

const cidrv6 = type('string').narrow((value) => {
	const parts = value.split('/')
	const [address, prefix] = parts

	return (
		parts.length === 2 &&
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

function isAbsoluteUrl(value: string, protocols: string[]): boolean {
	const url = new URL(value)

	return (
		protocols.includes(url.protocol) &&
		value.startsWith(`${url.protocol}//`) &&
		url.hostname !== '' &&
		url.username === '' &&
		url.password === '' &&
		url.hash === ''
	)
}

const httpUrl = type('string.url').narrow(
	(value, ctx) =>
		isAbsoluteUrl(value, ['http:', 'https:']) ||
		ctx.mustBe('an absolute http(s) URL without credentials or a fragment'),
)

const youtubeProxyUrl = type('string.url').narrow(
	(value, ctx) =>
		isAbsoluteUrl(value, ['http:']) ||
		ctx.mustBe('an absolute http:// proxy URL without credentials or a fragment'),
)

/**
 * Settings that decide where YouTube traffic goes. A mistake in one stops the server in every mode:
 * running without it would send that traffic from the server's own address.
 */
const YOUTUBE_PROXY_SETTINGS = ['SOUSVIDE_YOUTUBE_PROXY', 'SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL']

const commaSeparatedType = type('string').pipe(commaSeparated)

const authSecrets = commaSeparatedType.to(type('string >= 32').array()).default('')

const trustedProxies = commaSeparatedType.to(trustedProxy.array()).default('')

const bonjourName = type('string >= 1')
	.narrow((value, ctx) => Buffer.byteLength(value) <= 63 || ctx.mustBe('at most 63 UTF-8 bytes'))
	.narrow((value, ctx) => !/\p{Cc}/u.test(value) || ctx.mustBe('free of control characters'))
	.narrow(
		(value, ctx) =>
			!value.includes('.') || ctx.mustBe('free of dots (DNS label escaping is unsupported)'),
	)

function bonjourOriginError(value: string | undefined): string | undefined {
	const url = value === undefined ? null : URL.parse(value)

	if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
		return 'SOUSVIDE_PUBLIC_ORIGIN to be set to a LAN-reachable http(s) URL'
	}

	const host = url.hostname.replace(/\.$/u, '')

	if (
		(ipv4.allows(host) && host.startsWith('127.')) ||
		/^\[::ffff:7f[0-9a-f]{2}:/u.test(host) ||
		host.endsWith('.localhost') ||
		['localhost', '0.0.0.0', '[::]', '[::1]', '[::ffff:0:0]'].includes(host)
	) {
		return 'SOUSVIDE_PUBLIC_ORIGIN to use a hostname other than a loopback or unspecified address'
	}

	if (Buffer.byteLength(`origin=${url.origin}`) > 255) {
		return 'SOUSVIDE_PUBLIC_ORIGIN to fit in a 255-byte Bonjour TXT entry including origin='
	}

	return undefined
}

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
	SOUSVIDE_ENABLE_BONJOUR: type
		.enumerated('on', 'off')
		.configure({ message: 'Invalid option: expected one of "on"|"off"' })
		.default('off'),
	SOUSVIDE_BONJOUR_NAME: bonjourName.default('sousvide'),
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
	// Unset turns reporting channels to AiSList off.
	SOUSVIDE_AISLIST_REPORT_URL: serviceBaseUrl.optional(),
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
	// Empty turns DeArrow off, the same way.
	SOUSVIDE_DEARROW_URL: serviceBaseUrl.or("''").default(DEFAULT_DEARROW_URL),
	// Empty keeps YouTube's thumbnails.
	SOUSVIDE_DEARROW_THUMBNAIL_URL: serviceBaseUrl.or("''").default(DEFAULT_DEARROW_THUMBNAIL_URL),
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
	.narrow((value, ctx) => {
		if (value.SOUSVIDE_ENABLE_BONJOUR === 'off') {
			return true
		}

		const expected = bonjourOriginError(value.SOUSVIDE_PUBLIC_ORIGIN)

		return expected === undefined || ctx.reject({ expected, path: ['SOUSVIDE_ENABLE_BONJOUR'] })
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

const EMPTY_MEANS_OFF = new Set([
	'SOUSVIDE_SPONSORBLOCK_URL',
	'SPONSORBLOCK_URL',
	'SOUSVIDE_DEARROW_URL',
	'SOUSVIDE_DEARROW_THUMBNAIL_URL',
])

/*
 * Empty values count as unset, as they did before this module (`SOUSVIDE_BACKUP_DIR=` in a compose
 * file means "default"), except the SponsorBlock and DeArrow URLs, where empty means off: an old empty
 * `SPONSORBLOCK_URL` must still reach the rename check instead of turning SponsorBlock back on.
 */
export function environmentSnapshot(
	source: Record<string, string | undefined>,
): Record<string, string | undefined> {
	return Object.fromEntries(
		Object.entries(source).filter(
			([key, value]) =>
				(value !== '' || EMPTY_MEANS_OFF.has(key)) && !kubernetesServiceLink(key, value),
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

	const invalidKeys = new Set(result.issues.map((issue) => issue.path[0]))

	if (
		environment.NODE_ENV === 'production' ||
		YOUTUBE_PROXY_SETTINGS.some((key) => invalidKeys.has(key))
	) {
		throw new Error(message)
	}

	invariant.warn(message)
	// ArkType defaults apply to missing properties, not invalid values. Revalidate a fresh
	// snapshot without invalid variables so defaults and CSV morphs stay owned by the schema.

	const valid = Object.fromEntries(
		Object.entries(environment).filter(([key]) => !invalidKeys.has(key)),
	)

	// A field error can prevent the object-level Bonjour check from running on the first pass.
	if (valid.SOUSVIDE_ENABLE_BONJOUR === 'on') {
		const expected = bonjourOriginError(valid.SOUSVIDE_PUBLIC_ORIGIN)

		if (expected !== undefined) {
			invariant.warn(`Invalid configuration:\nSOUSVIDE_ENABLE_BONJOUR: ${expected}`)
			delete valid.SOUSVIDE_ENABLE_BONJOUR
		}
	}

	return configSchema.assert(valid)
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
	bonjour:
		values.SOUSVIDE_ENABLE_BONJOUR === 'on' && values.SOUSVIDE_PUBLIC_ORIGIN !== undefined
			? Object.freeze({
					name: values.SOUSVIDE_BONJOUR_NAME,
					origin: new URL(values.SOUSVIDE_PUBLIC_ORIGIN).origin,
				})
			: undefined,
	authSecrets: Object.freeze(values.SOUSVIDE_AUTH_SECRETS),
	sousvideAccess: values.SOUSVIDE_ACCESS,
	public: values.SOUSVIDE_ACCESS === 'public',
	sousvideRegistration: values.SOUSVIDE_REGISTRATION,
	invidiousApi: values.SOUSVIDE_ENABLE_INVIDIOUS_API === 'on',
	// Keeps channels on the AiSList out of recommendations; the list is downloaded from `aislistUrl`.
	aislist: values.SOUSVIDE_ENABLE_AISLIST === 'on',
	aislistUrl: values.SOUSVIDE_AISLIST_URL,
	// Where "Report AI generated channel" sends reports; null while either the list or reporting is off.
	aislistReportUrl:
		values.SOUSVIDE_ENABLE_AISLIST === 'on' ? (values.SOUSVIDE_AISLIST_REPORT_URL ?? null) : null,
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
	// Empty when the instance turns DeArrow off, like `sponsorblockUrl`.
	dearrowUrl: values.SOUSVIDE_DEARROW_URL.replace(/\/+$/u, ''),
	// Empty when the instance has no DeArrow thumbnail server.
	dearrowThumbnailUrl: values.SOUSVIDE_DEARROW_THUMBNAIL_URL.replace(/\/+$/u, ''),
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
