import type { ThemeStrings } from '#/lib/appearance'
import * as m from '#/server/i18n/paraglide/messages'

/** The theme switcher's text in the request's language; the switcher is an island, so it gets it as props. */
export function themeStrings(): ThemeStrings {
	return {
		label: m.theme_label(),
		system: m.theme_system(),
		light: m.theme_light(),
		dark: m.theme_dark(),
	}
}
