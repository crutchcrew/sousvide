export const QUALITY_PREFERENCES = [
	'auto',
	'144p',
	'240p',
	'360p',
	'480p',
	'720p',
	'1080p',
	'1440p',
	'2160p',
	'max',
] as const

export type QualityPreference = (typeof QUALITY_PREFERENCES)[number]

export const MINIMUM_QUALITIES = [
	'144p',
	'240p',
	'360p',
	'480p',
	'720p',
	'1080p',
	'1440p',
	'2160p',
] as const

export type MinimumQuality = (typeof MINIMUM_QUALITIES)[number]
