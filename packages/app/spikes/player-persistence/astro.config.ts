import svelte from '@astrojs/svelte'
import { tailwindReference } from '@sousvide/ui/tailwind-reference'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

// The app's client build settings that reach the player, without its server, data or CSP.
export default defineConfig({
	root: import.meta.dirname,
	integrations: [svelte()],
	vite: {
		plugins: [tailwindReference(`${import.meta.dirname}/../../src/main.css`), tailwindcss()],
		ssr: { noExternal: ['astro', '@sousvide/player', '@sousvide/ui', '@lucide/svelte'] },
		build: { assetsInlineLimit: 0 },
	},
})
