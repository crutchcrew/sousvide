import type { Plugin } from 'vite'

const componentStyle = /\?(?:svelte|astro)&type=style&/u

const tailwindFeature = /@apply\b|@variant\b|(?:^|[^-\w])theme\(|--(?:theme|spacing|alpha)\(/u

const reference = /@reference\b/u

/*
 * Tailwind compiles every Svelte and Astro <style> block as a separate stylesheet, so `@apply`,
 * `@variant` and `--theme()` there can't see the theme. This adds `@reference` to the build's
 * Tailwind entry, which brings in the theme and utilities without emitting any CSS. It must come
 * before `tailwindcss()` in the Vite plugins.
 */
export function tailwindReference(entry: string): Plugin {
	// No newline, so existing source maps stay correct line for line.
	const line = `@reference ${JSON.stringify(entry)}; `

	return {
		name: 'sousvide:tailwind-reference',
		enforce: 'pre',
		transform: {
			order: 'pre',
			filter: { id: componentStyle, code: tailwindFeature },
			handler(code) {
				return reference.test(code) ? null : { code: line + code, map: null }
			},
		},
	}
}
