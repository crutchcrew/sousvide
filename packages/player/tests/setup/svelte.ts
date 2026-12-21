import { plugin } from 'bun'
import { readFileSync } from 'node:fs'

import { compile } from 'svelte/compiler'

/*
 * Specs mount the player's parts in happy-dom, so `.svelte` files compile for the client. The test
 * task runs with the `browser` condition, which gives Svelte's client entry points, where `mount` works.
 */
plugin({
	name: 'svelte',
	setup(build) {
		build.onLoad({ filter: /\.svelte$/u }, ({ path }) => {
			const { js } = compile(readFileSync(path, 'utf8'), { filename: path, generate: 'client' })

			return { contents: js.code, loader: 'js' }
		})
	},
})
