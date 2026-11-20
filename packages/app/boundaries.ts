/*
 * The app's layer boundaries, enforced with eslint-plugin-boundaries. Paths are relative to the
 * repository root, where `vp check` runs. Layer patterns are file patterns with extensions, because v7
 * element patterns match folders and add a recursive glob even with partialMatch: false; `stopMatching`
 * keeps the first matching layer.
 */
import type { OxlintOverride } from 'vite-plus/lint'

export const boundariesSettings = {
	'boundaries/root-path': 'packages/app',
	'import/resolver': { typescript: { project: 'packages/app/tsconfig.json' } },
	'boundaries/files': [
		// Tag tests first, so a test keeps its layer too
		{ pattern: '**/*.spec.ts', category: 'test' },
		{ category: 'bootstrap', pattern: 'src/bootstrap.ts', stopMatching: true },
		{ category: 'server', pattern: 'src/server/**', stopMatching: true },
		{ category: 'lib', pattern: 'src/lib/**', stopMatching: true },
		{ category: 'component-astro', pattern: 'src/components/**/*.astro', stopMatching: true },
		{ category: 'component-svelte', pattern: 'src/components/**', stopMatching: true },
		{
			category: 'feature-canary',
			pattern: ['src/features/*/canary.ts', 'src/features/*/server/canary.ts'],
			stopMatching: true,
			capture: ['feature'],
		},
		{
			category: 'feature-server',
			pattern: ['src/features/*/server/**', 'src/features/*/server.*'],
			stopMatching: true,
			capture: ['feature'],
		},
		{
			category: 'feature-shared',
			pattern: 'src/features/*/shared/**',
			stopMatching: true,
			capture: ['feature'],
		},
		{
			category: 'feature-client-astro',
			pattern: ['src/features/*/client/**/*.astro', 'src/features/*/*.astro'],
			stopMatching: true,
			capture: ['feature'],
		},
		{
			category: 'feature-client',
			pattern: ['src/features/*/client/**', 'src/features/*/client.*', 'src/features/*/*.svelte'],
			stopMatching: true,
			capture: ['feature'],
		},
		{
			category: 'feature-root',
			pattern: 'src/features/*/**',
			stopMatching: true,
			capture: ['feature'],
		},
		// Pages, layouts, `middleware.ts`, `jobs.ts` and anything else under `src/` that fits no layer
		{ category: 'entry', pattern: 'src/**', stopMatching: true },
	],
}

export const boundariesOverride = {
	files: ['packages/app/**'],
	jsPlugins: ['eslint-plugin-boundaries'],
	rules: {
		'boundaries/dependencies': [
			'error',
			{
				default: 'disallow',
				checkAllOrigins: true,
				policies: [
					// Packages and built-ins are fine everywhere; the isomorphic policies at the end narrow that
					{ allow: { to: { module: { origin: ['external', 'core'] } } } },
					{
						from: { file: { categories: ['entry'] } },
						allow: {
							to: {
								file: {
									categories: [
										'bootstrap',
										'server',
										'lib',
										'component-astro',
										'component-svelte',
										'feature-canary',
										'feature-server',
										'feature-shared',
										'feature-client-astro',
										'feature-client',
										'feature-root',
										'entry',
									],
								},
							},
						},
					},
					{
						from: { file: { categories: ['bootstrap'] } },
						allow: { to: [{ file: { categories: ['server', 'lib', 'feature-canary'] } }] },
						message: 'bootstrap.ts may import only server/, lib/ and feature canary entrypoints',
					},
					{
						from: { file: { categories: ['feature-server', 'feature-root', 'feature-canary'] } },
						allow: {
							to: [
								{ file: { categories: ['server', 'lib'] } },
								{
									file: {
										categories: 'feature-server',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-shared',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-root',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-canary',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
							],
						},
						message: 'feature server may import only its own shared, server/ and lib/',
					},
					{
						from: { file: { categories: ['feature-client'] } },
						allow: {
							to: [
								{ file: { categories: ['lib', 'component-astro', 'component-svelte'] } },
								{
									file: {
										categories: 'feature-shared',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-client',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-root',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-client-astro',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
							],
						},
						message:
							'feature client may import only its own shared and client, components/ and lib/',
					},
					// Server-rendered `.astro` ships no JS, so it may also import server/ and its own feature's server
					{
						from: { file: { categories: ['feature-client-astro'] } },
						allow: {
							to: [
								{ file: { categories: ['lib', 'component-astro', 'component-svelte', 'server'] } },
								{
									file: {
										categories: 'feature-shared',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-client',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-root',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-client-astro',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
								{
									file: {
										categories: 'feature-server',
										captured: { feature: '{{ from.file.captured.feature }}' },
									},
								},
							],
						},
						message:
							'feature .astro may import only its own feature, components/, server/ and lib/',
					},
					{
						from: { file: { categories: ['feature-shared'] } },
						allow: { to: { file: { categories: ['lib'] } } },
						message: 'shared may import only lib/',
					},
					// Shared re-exports server schema types, type-only
					{
						from: { file: { categories: ['feature-shared'] } },
						dependency: { kind: 'type' },
						allow: { to: { file: { categories: ['server'] } } },
					},
					{
						from: { file: { categories: ['component-astro'] } },
						allow: {
							to: {
								file: { categories: ['server', 'lib', 'component-astro', 'component-svelte'] },
							},
						},
						message: 'components/*.astro may import only server/, lib/ and components',
					},
					{
						from: { file: { categories: ['component-svelte'] } },
						allow: { to: { file: { categories: ['lib', 'component-astro', 'component-svelte'] } } },
						message: 'components/*.svelte may import only lib/ and components',
					},
					{
						from: { file: { categories: ['server'] } },
						allow: { to: { file: { categories: ['server', 'lib'] } } },
						message: 'server/ may import only server/ and lib/',
					},
					{
						from: { file: { categories: ['lib'] } },
						allow: { to: { file: { categories: ['lib'] } } },
						message: 'lib/ may import only lib/',
					},
					// Tests may import the entrypoint they exercise; a server/ test may import feature canary entrypoints
					{
						from: { file: { categories: 'test' } },
						allow: { to: { file: { categories: ['entry'] } } },
					},
					{
						from: { file: { categories: { allOf: ['server', 'test'] } } },
						allow: { to: { file: { categories: ['feature-canary'] } } },
					},
					// Isomorphic layers never use runtime built-ins
					{
						from: { file: { categories: ['lib', 'feature-shared', 'component-svelte'] } },
						disallow: { to: { module: { source: ['node:*', 'bun:*', 'bun'] } } },
						message: 'isomorphic code must not import runtime built-ins',
					},
					{
						from: { file: { categories: ['feature-shared'] } },
						disallow: { to: { module: { origin: ['external'] } } },
						message: 'feature shared files must not import external packages',
					},
					// Tests import `bun:test` and friends
					{
						from: { file: { categories: 'test' } },
						allow: { to: { module: { origin: ['external', 'core'] } } },
					},
				],
			},
		],
	},
} satisfies OxlintOverride
