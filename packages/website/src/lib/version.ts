/*
 * The version the docs describe: the latest release. CI passes the release tag as
 * `SOUSVIDE_VERSION` (`v1.2.3` or `1.2.3`); without it the app's package version is used.
 */
export function resolveVersion(fromEnvironment: string | undefined, fallback: string): string {
	const version = fromEnvironment?.trim().replace(/^v/iu, '')

	return version === undefined || version === '' ? fallback : version
}
