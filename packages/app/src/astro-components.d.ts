/*
 * Svelte-check can't read `.astro` files, so a `.svelte` file that reaches one (through a workspace
 * package's index) sees it through this stand-in. `astro check` resolves the real component and
 * checks its props.
 */
declare module '*.astro' {
	import type { AstroComponentFactory } from 'astro/runtime/server/index.js'

	const Component: AstroComponentFactory

	export default Component
}
