export { MINIMUM_QUALITIES, QUALITY_PREFERENCES } from '#/lib/quality-preferences'

export type { MinimumQuality, QualityPreference } from '#/lib/quality-preferences'

export type { Preferences } from '#/server/db/schema/users'

const QUALITY_LABELS = new Map([
	['auto', 'Auto'],
	['max', 'Max'],
])

/** Returns "Auto", "Max", or the `{number}p` string unchanged. */
// oxlint-disable-next-line eslint/func-style, typescript/explicit-module-boundary-types
export const qualityLabel = (value: string) => QUALITY_LABELS.get(value) ?? value

const QUALITY_BADGES = new Map([
	[1080, 'HD'],
	[1440, '2K'],
	[2160, '4K'],
])

/** Badge label ("HD", "2K", "4K") for a video height or a `{n}p` preference; null below HD. */
// oxlint-disable-next-line eslint/func-style
export const qualityBadge = (height: number | string | null): string | null =>
	// oxlint-disable-next-line unicorn/prefer-number-coercion, anti-slop/no-runtime-typeof
	QUALITY_BADGES.get(typeof height === 'string' ? Number.parseInt(height, 10) : (height ?? 0)) ??
	null
