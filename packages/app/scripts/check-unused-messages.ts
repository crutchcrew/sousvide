/*
 * Fails when `en.json` has a message that nothing in `src/` uses. Usage is found by the way CONTRIBUTING.md
 * says to call one: `m.key`, in a file that imports `paraglide/messages`.
 */

import { file, Glob } from 'bun'
import { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'

import english from '../messages/en.json'

const cwd = new URL('../', import.meta.url).pathname

const sources = [...new Glob('src/**/*.{astro,svelte,ts}').scanSync({ cwd })].filter(
	(path) => !path.endsWith('.spec.ts') && !path.startsWith('src/server/i18n/paraglide/'),
)

const used = await Promise.all(
	sources.map(async (path) => {
		const source = await file(`${cwd}${path}`).text()

		return source.includes('/paraglide/messages')
			? [...source.matchAll(/\bm\.(?<key>\w+)/gu)].map((match) => match.groups?.key)
			: []
	}),
)

const usedKeys = new Set(used.flat())

const unused = Object.keys(english).filter((key) => !usedKeys.has(key))

if (unused.length > 0) {
	invariant.error(`Messages in messages/en.json that nothing uses: ${unused.join(', ')}`)
	invariant.error('Delete them from every language, or call them as `m.key()`')
	exit(1)
}

invariant.log('Every message is used')
