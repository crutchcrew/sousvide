/*
 * The appearance axis on <html>: `data-scheme` (color scheme). It lives on the account and in a
 * cookie, so anonymous visitors and the first request after sign-in render right too. The theme's
 * `dark` variant in packages/ui/src/theme.css resolves it, falling back to the OS for `system`.
 */

export const COLOR_SCHEMES = ['light', 'dark', 'system'] as const

export type ColorScheme = (typeof COLOR_SCHEMES)[number]

/** The theme switcher's text: its label and the name of each scheme. */
export type ThemeStrings = Record<ColorScheme | 'label', string>

/** Literal background colors for the browser chrome; kept in sync with packages/ui/src/theme.css. */
export const THEME_COLORS = { light: '#ffffff', dark: '#0b0b0b' } as const

export const SCHEME_COOKIE = 'sousvide:scheme'

/** One year, like the sidebar cookie: a preference, not a session. */
export const APPEARANCE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export const COLOR_SCHEME_LABELS: Record<ColorScheme, string> = {
	light: 'Light',
	dark: 'Dark',
	system: 'System',
}

export function parseColorScheme(value: string | null | undefined): ColorScheme | null {
	return COLOR_SCHEMES.find((scheme) => scheme === value) ?? null
}

/** Switches the page now and remembers the choice in the cookie; the account is updated separately. */
export function applyColorScheme(scheme: ColorScheme): void {
	document.documentElement.dataset.scheme = scheme

	for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
		meta.remove()
	}

	const schemes = scheme === 'system' ? (['light', 'dark'] as const) : [scheme]

	for (const value of schemes) {
		const meta = document.createElement('meta')
		meta.name = 'theme-color'
		meta.content = THEME_COLORS[value]

		if (scheme === 'system') {
			meta.setAttribute('media', `(prefers-color-scheme: ${value})`)
		}

		document.head.append(meta)
	}

	const secure = location.protocol === 'https:' ? '; secure' : ''
	// oxlint-disable-next-line unicorn/no-document-cookie
	document.cookie = `${SCHEME_COOKIE}=${scheme}; path=/; max-age=${APPEARANCE_COOKIE_MAX_AGE}; samesite=lax${secure}`
}

/** Saves the scheme on the signed-in account (the API refreshes the cookie too). */
export async function saveColorScheme(scheme: ColorScheme): Promise<void> {
	const response = await fetch('/api/account/preferences', {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ colorScheme: scheme }),
	})

	if (!response.ok) {
		throw new Error('Could not save your color scheme')
	}
}
