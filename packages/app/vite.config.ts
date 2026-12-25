import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			'compile-i18n': {
				command: 'bun run i18n:compile',
				cache: { input: ['project.inlang/**', 'messages/**'] },
			},
			'i18n:check:en': {
				command:
					'bun --bun inlang check --project ./project.inlang --missing-translations --locales en',
				cache: { input: ['project.inlang/**', 'messages/**'] },
			},
			'i18n:check:rules': {
				command:
					'bun --bun inlang check --project ./project.inlang --empty-translations --empty-variants --missing-variables --unknown-variables --missing-markup --missing-variants --missing-selectors',
				cache: { input: ['project.inlang/**', 'messages/**'] },
			},
			// The root `vp check` (tsrs) checks `.ts` files; these scoped checks cover `.astro` and `.svelte` in parallel
			'typecheck:astro': {
				command: 'bun --bun astro check --tsconfig ./tsconfig.astro.json',
				dependsOn: ['compile-i18n'],
				cache: {
					input: [
						{ auto: true },
						'messages/**',
						'project.inlang/**',
						'!src/server/i18n/paraglide/**',
					],
				},
			},
			'typecheck:svelte': {
				command:
					'bun --bun svelte-check --tsconfig ./tsconfig.svelte.json --diagnostic-sources js,svelte --fail-on-warnings',
				dependsOn: ['compile-i18n'],
				cache: {
					input: [
						{ auto: true },
						'messages/**',
						'project.inlang/**',
						'!src/server/i18n/paraglide/**',
						'!.astro/**',
					],
				},
			},
			typecheck: {
				command: 'true',
				cache: false,
				dependsOn: ['i18n:check:en', 'i18n:check:rules', 'typecheck:astro', 'typecheck:svelte'],
			},
			test: {
				command: 'bun test',
				dependsOn: ['compile-i18n'],
				cache: {
					input: [
						{ auto: true },
						'messages/**',
						'project.inlang/**',
						'!src/server/i18n/paraglide/**',
						'!.astro/**',
						'!dist/**',
					],
				},
			},
			build: { command: 'bun --bun astro build' },
			'check-migrations': { command: 'bun scripts/check-migrations.ts', cache: false },
		},
	},
})
