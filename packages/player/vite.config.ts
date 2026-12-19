import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root type check can't read `.svelte` files, so svelte-check covers them
			typecheck: {
				command:
					'bun --bun svelte-check --tsconfig ./tsconfig.json --diagnostic-sources js,svelte --fail-on-warnings',
			},
			test: { command: 'bun test' },
		},
	},
})
