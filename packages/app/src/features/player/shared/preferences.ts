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
