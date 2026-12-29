import { configs as fmt } from '@configg/bases/oxfmt'
import { antiSlop, bunTest, configs as lint } from '@configg/bases/oxlint'
import { defineConfig } from 'vite-plus'

import { boundariesOverride, boundariesSettings } from './packages/app/boundaries'

export default defineConfig({
	fmt: {
		...fmt.scripts,
		ignorePatterns: [
			'bun.lock',
			// Drizzle generates the migrations, which must never change once shipped
			'packages/app/src/db/migrations/**',
		],
		// The Astro packages format their markup, and sort Tailwind classes against their own stylesheet.
		// The player formats as the app does, which compiles its sources.
		overrides: [
			{
				files: ['packages/app/**'],
				options: fmt.client.with({
					astro: true,
					svelte: true,
					sortTailwindcss: { functions: [], stylesheet: 'packages/app/src/main.css' },
				}),
			},
			{
				files: ['packages/player/**'],
				options: fmt.client.with({
					svelte: true,
					sortTailwindcss: { functions: [], stylesheet: 'packages/app/src/main.css' },
				}),
			},
			{
				files: ['packages/ui/**'],
				options: fmt.client.with({
					astro: true,
					svelte: true,
					sortTailwindcss: { functions: [], stylesheet: 'packages/ui/src/stories/astrobook.css' },
				}),
			},
			{
				files: ['packages/website/**'],
				options: fmt.client.with({
					astro: true,
					svelte: true,
					sortTailwindcss: { functions: [], stylesheet: 'packages/website/src/main.css' },
				}),
			},
		],
	},
	lint: {
		extends: [lint.client, antiSlop, bunTest],
		ignorePatterns: [
			// Shaka's stubs are Closure-style stand-ins for upstream files, not our code
			'packages/shaka/stubs/**',
		],
		// Warnings fail the check too, and per-line suppressions must not outlive the violation they cover
		options: { denyWarnings: true, reportUnusedDisableDirectives: 'error' },
		settings: boundariesSettings,
		plugins: ['import'],
		overrides: [
			// A spec's `describe` holds all its cases
			{
				files: ['**/*.spec.ts'],
				rules: { 'eslint/max-lines-per-function': 'off' },
			},
			{
				files: ['**/client/**', 'packages/player/src/engine/**', '**/*.svelte', '**/*.svelte.ts'],
				rules: {
					'eslint/no-restricted-imports': [
						'error',
						{
							paths: [
								{
									name: 'arktype',
									message:
										'arktype is ~46 kB gzip and not tree-shakable; parse client-side input with valibot',
								},
							],
							patterns: [
								{
									group: ['**/i18n', '**/i18n/index', '**/i18n/index.*'],
									allowTypeImports: true,
									message: 'Pass translated messages as props from the rendering .astro file.',
								},
							],
						},
					],
				},
			},
			{
				files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
				globals: {
					$state: 'readonly',
					$derived: 'readonly',
					$effect: 'readonly',
					$props: 'readonly',
					$bindable: 'readonly',
					$inspect: 'readonly',
					$host: 'readonly',
				},
			},
			// A `.svelte.ts` module is one program, so `no-undef` is safe there
			{ files: ['**/*.svelte.ts', '**/*.svelte.js'], rules: { 'eslint/no-undef': 'error' } },
			{
				// Oxlint lints `<script module>` and `<script>` as separate programs, so a binding shared between them reads as undefined
				files: ['**/*.svelte'],
				rules: { 'eslint/no-undef': 'off' },
			},
			{
				// Oxlint lints the frontmatter and `<script>` tags of `.astro` files but not the template, so reads there are invisible to it
				files: ['**/*.astro'],
				globals: { Astro: 'readonly', Fragment: 'readonly' },
				rules: { 'eslint/no-undef': 'error', 'eslint/no-useless-assignment': 'off' },
			},
			// Astro route files take their parameter names (`[videoId].ts`), and the rule can't be disabled inline
			{ files: ['packages/*/src/pages/**'], rules: { 'unicorn/filename-case': 'off' } },
			boundariesOverride,
			{
				// Playwright has no `it`: e2e specs use `test` inside one top-level `test.describe`
				files: ['packages/app/tests/e2e/**'],
				jsPlugins: ['eslint-plugin-playwright'],
				rules: {
					'playwright/require-hook': 'error',
					'playwright/require-top-level-describe': ['error', { maxTopLevelDescribes: 1 }],
					'playwright/missing-playwright-await': 'error',
					'playwright/no-conditional-in-test': 'warn',
					'playwright/no-focused-test': 'error',
					'playwright/no-skipped-test': 'warn',
					'playwright/no-wait-for-timeout': 'warn',
					'playwright/valid-expect': 'error',
				},
			},
		],
		rules: {
			// Enabling the `import` plugin turns on its whole category set; only `no-cycle` is wanted
			'import/consistent-type-specifier-style': 'off',
			'import/exports-last': 'off',
			'import/group-exports': 'off',
			'import/max-dependencies': 'off',
			'import/newline-after-import': 'off',
			'import/no-anonymous-default-export': 'off',
			'import/no-default-export': 'off',
			'import/no-duplicates': 'off',
			'import/no-named-export': 'off',
			'import/no-namespace': 'off',
			'import/no-nodejs-modules': 'off',
			'import/no-relative-parent-imports': 'off',
			'import/no-unassigned-import': 'off',
			'import/unambiguous': 'off',
			'import/no-cycle': ['error', { ignoreTypes: true }],
			// The tsrs checker reports every drizzle transaction passed as a `LibraryDb` (database | transaction)
			// as not being a database instance, though the union accepts it
			'typescript/no-unsafe-class-instance-assignment': 'off',
			// Import Bun's APIs from 'bun', so the code that uses them is visible in imports
			'eslint/no-restricted-globals': [
				'error',
				{
					name: 'Bun',
					message: "Import the API from 'bun' instead (`import { file } from 'bun'`).",
				},
			],
		},
	},
})
