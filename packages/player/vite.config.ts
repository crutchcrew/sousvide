import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root `vp check` (tsrs) checks `.ts` files; this scoped check covers `.svelte` files
			typecheck: {
				command:
					'bun --bun svelte-check --tsconfig ./tsconfig.svelte.json --diagnostic-sources js,svelte --fail-on-warnings',
			},
			// The component specs mount Svelte's client build (the browser condition) and stand in for the
			// engine with a module mock, which `--isolate` keeps inside their file
			test: { command: 'bun test --conditions browser --isolate' },
		},
	},
})
