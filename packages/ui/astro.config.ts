import svelte from '@astrojs/svelte'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'
import astrobook from 'astrobook'

import { tailwindReference } from './build/tailwind-reference'

// This config serves the Astrobook dev site and checks the package with astro check.
export default defineConfig({
	integrations: [
		svelte(),
		astrobook({
			title: 'Sousvide UI',
			directory: 'src',
			css: ['./src/stories/astrobook.css'],
			head: './src/stories/head.astro',
		}),
	],
	vite: {
		plugins: [tailwindReference(`${import.meta.dirname}/src/stories/astrobook.css`), tailwindcss()],
	},
	server: { port: 6006 },
})
