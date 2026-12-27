import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root `vp check` (tsrs) checks `.ts` files; these scoped checks cover `.astro` and `.svelte` in parallel.
			// `astro check` also takes the stories: only it sees the real props of the `.astro` components they import
			'typecheck:astro': {
				command: 'bun --bun astro check --tsconfig ./tsconfig.astro.json',
			},
			'typecheck:svelte': {
				command:
					'bun --bun svelte-check --tsconfig ./tsconfig.svelte.json --diagnostic-sources js,svelte --fail-on-warnings',
				cache: { input: [{ auto: true }, '!.astro/**'] },
			},
			typecheck: {
				command: 'true',
				cache: false,
				dependsOn: ['typecheck:astro', 'typecheck:svelte'],
			},
			test: { command: 'bun test' },
		},
	},
})
