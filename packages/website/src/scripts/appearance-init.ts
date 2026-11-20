/*
 * Applies the saved appearance before first paint. It runs inline in <head>, so it is plain
 * JavaScript: no imports, no type annotations. The attributes are the ones the app uses; without
 * them the OS color scheme decides.
 */
try {
	const root = document.documentElement
	const scheme = localStorage.getItem('sousvide:scheme')

	if (scheme === 'light' || scheme === 'dark') {
		root.dataset.scheme = scheme
	}
} catch {
	// Storage can be blocked; the defaults stand.
}
