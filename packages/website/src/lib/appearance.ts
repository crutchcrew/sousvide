/*
 * The appearance axis on <html>: `data-scheme` is light, dark or absent (the OS
 * decides). The choice is kept in localStorage and applied before paint by
 * scripts/appearance-init.ts; these helpers change it afterwards.
 */
export type Scheme = 'light' | 'dark' | 'system'

export const SCHEME_KEY = 'sousvide:scheme'

export function isScheme(value: string): value is Scheme {
	return value === 'light' || value === 'dark' || value === 'system'
}

export function currentScheme(): Scheme {
	const { scheme } = document.documentElement.dataset

	return scheme === 'light' || scheme === 'dark' ? scheme : 'system'
}

function store(key: string, value: string | null): void {
	try {
		if (value === null) {
			localStorage.removeItem(key)
		} else {
			localStorage.setItem(key, value)
		}
	} catch {
		// Storage can be blocked: the choice still applies to this page.
	}
}

export function applyScheme(scheme: Scheme): void {
	if (scheme === 'system') {
		delete document.documentElement.dataset.scheme
		store(SCHEME_KEY, null)
	} else {
		document.documentElement.dataset.scheme = scheme
		store(SCHEME_KEY, scheme)
	}

	document.dispatchEvent(new CustomEvent('sousvide:appearance'))
}
