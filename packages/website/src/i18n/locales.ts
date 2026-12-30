export const LOCALES = ['en', 'de', 'fr', 'es', 'pt', 'pl', 'ru', 'uk', 'be', 'ja', 'zh'] as const

export type Locale = (typeof LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'en'

/** Each locale's name in its own language, for a language switcher. */
export const LOCALE_NAMES: Record<Locale, string> = {
	en: 'English',
	de: 'Deutsch',
	ru: 'Русский',
	uk: 'Українська',
	be: 'Беларуская',
	fr: 'Français',
	es: 'Español',
	pt: 'Português (Brasil)',
	pl: 'Polski',
	ja: '日本語',
	zh: '简体中文',
}

/*
 * Each locale's BCP 47 language tag, for `lang` and `hreflang`. The path prefix stays the short id:
 * `/pt/` is Brazilian Portuguese and `/zh/` Simplified Chinese.
 */
export const LANGUAGE_TAGS: Record<Locale, string> = {
	en: 'en',
	de: 'de',
	fr: 'fr',
	es: 'es',
	pt: 'pt-BR',
	pl: 'pl',
	ru: 'ru',
	uk: 'uk',
	be: 'be',
	ja: 'ja',
	zh: 'zh-Hans',
}

/** Each locale as Open Graph names it (`language_TERRITORY`). */
export const OG_LOCALES: Record<Locale, string> = {
	en: 'en_US',
	de: 'de_DE',
	ru: 'ru_RU',
	uk: 'uk_UA',
	be: 'be_BY',
	fr: 'fr_FR',
	es: 'es_ES',
	pt: 'pt_BR',
	pl: 'pl_PL',
	ja: 'ja_JP',
	zh: 'zh_CN',
}

export function isLocale(value: string): value is Locale {
	return LOCALES.some((locale) => locale === value)
}
