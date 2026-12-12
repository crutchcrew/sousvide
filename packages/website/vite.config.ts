import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root type check can't read `.astro` or `.svelte` files: astro check covers the first, svelte-check the second
			typecheck: {
				command:
					'bun --bun astro check && bun --bun svelte-check --tsconfig ./tsconfig.json --diagnostic-sources js,svelte --fail-on-warnings',
			},
			test: { command: 'bun test' },
			// Builds the site, then checks that dist/ holds every file a deployment needs. The docs
			// describe the release in SOUSVIDE_VERSION and optionally include analytics; file tracking can't see env changes.
			build: {
				command: ['bun --bun astro build', 'bun scripts/check-dist.ts'],
				cache: { env: ['SOUSVIDE_VERSION', 'SOUSVIDE_WEBSITE_CF_BEACON_TOKEN'] },
			},
		},
	},
})
