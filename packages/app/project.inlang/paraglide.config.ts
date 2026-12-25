import { defineConfig } from '@inlang/paraglide-js'

/** Shared by the Vite plugin and the `paraglide-js compile` step the type check and tests run first. */
export default defineConfig({
	// A `lib` folder, so the layer rules in boundaries.ts let pages, features and components import it
	outdir: './src/lib/paraglide',
	outputStructure: 'message-modules',
	strategy: ['cookie', 'preferredLanguage', 'baseLocale'],
	isServer: 'import.meta.env.SSR',
})
