import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			// The root `vp check` (tsrs) checks `.ts` files; these scoped checks cover `.astro` and `.svelte` in parallel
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
			test: {
				command: 'bun test',
				cache: { input: [{ auto: true }, '!dist/**', '!.astro/**'] },
			},
			// Builds the site, then checks that dist/ holds every file a deployment needs. The docs
			// describe the release in SOUSVIDE_VERSION and optionally include analytics; file tracking can't see env changes.
			build: {
				command: ['bun --bun astro build', 'bun scripts/check-dist.ts'],
				cache: { env: ['SOUSVIDE_VERSION', 'SOUSVIDE_WEBSITE_CF_BEACON_TOKEN'] },
			},
		},
	},
})
