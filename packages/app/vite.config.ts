import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root type check can't read `.astro` or `.svelte` files: astro check covers the first, svelte-check the second
			typecheck: {
				command:
					'bun run i18n:compile && bun run i18n:check && bun --bun astro check && bun --bun svelte-check --tsconfig ./tsconfig.json --diagnostic-sources js,svelte --fail-on-warnings',
			},
			test: { command: 'bun run i18n:compile && bun test' },
			build: { command: 'bun --bun astro build' },
			'check-migrations': { command: 'bun scripts/check-migrations.ts', cache: false },
		},
	},
})
