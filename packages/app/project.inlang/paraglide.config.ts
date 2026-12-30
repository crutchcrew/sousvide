import { defineConfig } from '@inlang/paraglide-js'

import { writePseudoLocales } from '../src/server/i18n/pseudo-locales'

// Every compile loads this file first, so the test-only languages always match `en.json`
writePseudoLocales(`${import.meta.dirname}/../messages`)

/** Read by the Vite plugin and by `bun run i18n:compile`, which the type check and the tests run first. */
export default defineConfig({
	// Under `server/`, so the layer rules in boundaries.ts keep messages out of islands
	outdir: './src/server/i18n/paraglide',
	outputStructure: 'message-modules',
	emitTsDeclarations: true,
	// The request's language comes from `server/i18n/locale.ts`; anything outside a request is English
	strategy: ['baseLocale'],
})
