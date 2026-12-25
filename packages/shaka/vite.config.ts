import { defineConfig } from 'vite-plus'

// Vite+ caches each task on the files it reads and writes, tracked as it runs
export default defineConfig({
	run: {
		tasks: {
			build: { command: 'bun scripts/build.ts 5.3.8-r1' },
			// Smoke-tests this build, then the published copy the app installs, which is what users get
			test: {
				command: [
					'bun scripts/smoke.ts',
					'bun scripts/smoke.ts ../app/node_modules/@crutchcrew/shaka',
				],
				dependsOn: ['build'],
			},
		},
	},
})
