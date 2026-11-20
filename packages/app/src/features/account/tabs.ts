export const SETTINGS_TABS = [
	{ id: 'profile', label: 'Profile' },
	{ id: 'appearance', label: 'Appearance' },
	{ id: 'player', label: 'Player' },
	{ id: 'security', label: 'Security' },
	{ id: 'data', label: 'Data' },
	{ id: 'recommendations', label: 'Recommendations' },
	{ id: 'hidden', label: 'Hidden content' },
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]['id']

export function parseSettingsTab(value: string | undefined): SettingsTab | null {
	return SETTINGS_TABS.find((tab) => tab.id === value)?.id ?? null
}

/** `/account` is the Profile tab; every other tab lives at `/account/<id>`. */
export function settingsTabHref(tab: SettingsTab): string {
	return tab === 'profile' ? '/account' : `/account/${tab}`
}
