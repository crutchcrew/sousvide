/*
 * Settings from before every name took the `SOUSVIDE_` prefix, so an instance upgraded without
 * renaming them is told what to rename instead of silently falling back to the defaults.
 */

// HOST and PORT are checked separately: the Node adapter reads those itself, so they can be set for
// reasons of their own.
const RENAMED_SETTINGS = [
	'AISLIST_URL',
	'AUTH_SECRETS',
	'BACKUP_DIR',
	'CANARY_WEBHOOK_URL',
	'DATABASE_PATH',
	'DATA_DIR',
	'ENABLE_AISLIST',
	'ENABLE_INVIDIOUS_API',
	'HSTS',
	'HSTS_INCLUDE_SUBDOMAINS',
	'HSTS_MAX_AGE',
	'HTTP_REDIRECT_PORT',
	'IMAGE_CACHE_BYTES',
	'IMAGE_CACHE_DIR',
	'METRICS_TOKEN',
	'MIGRATIONS_PATH',
	'PASSWORD_CONCURRENCY',
	'PROXY_DAILY_BYTES',
	'PUBLIC_DOCS',
	'PUBLIC_ORIGIN',
	'SPONSORBLOCK_URL',
	'TLS_CERT_PATH',
	'TLS_KEY_PATH',
	'TRUST_PROXY',
	'YOUTUBE_DISLIKES_ENABLED',
	'YOUTUBE_DISLIKES_URL_OVERRIDE',
] as const

/*
 * `src/start.ts` hands SOUSVIDE_HOST and SOUSVIDE_PORT to the adapter as HOST and PORT, so a HOST or PORT
 * that differs from them would be silently overridden, as in the image, which sets both.
 */
const ADAPTER_SETTINGS = ['HOST', 'PORT'] as const

/** The renames to report for `environment`, or `null` when it uses no old name. */
export function renamedSettingsMessage(
	environment: Record<string, string | undefined>,
): string | null {
	const renamed = [
		...RENAMED_SETTINGS.filter((name) => environment[name] !== undefined),
		...ADAPTER_SETTINGS.filter((name) => {
			const current = environment[`SOUSVIDE_${name}`]

			return (
				environment[name] !== undefined && current !== undefined && environment[name] !== current
			)
		}),
	]

	if (renamed.length === 0) {
		return null
	}

	return `Renamed settings, set them under their new names:\n${renamed
		.map((name) => `${name} is now SOUSVIDE_${name}`)
		.join('\n')}`
}
