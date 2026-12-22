import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

import { parse } from 'svelte/compiler'

const root = join(import.meta.dirname, '..')

/* A module only the app has, by its name or its aliases, or one only Astro serves. */
const appModule = /^(?:@sousvide\/app(?:\/|$)|#(?:tests)?\/|astro:)/u

/* A route of the app; `appTies` lets the package's own name pass, which has the same shape. */
const appRoute = /\/(?:api|player)\//u

/* Specs and their harnesses stand in for the app, so they may name its routes. */
const testFile = /^tests\/|\.spec\.ts$|-test-harness\.ts$/u

/* Where a syntax tree keeps its comments: on the root, and beside the code they sit next to. */
const commentKeys = new Set(['comments', 'leadingComments', 'trailingComments'])

/* Where it keeps text: a literal's `value`, a template piece's `cooked`, markup's `data`. */
const textKeys = new Set(['value', 'cooked', 'data'])

interface SyntaxNode {
	type?: string
}

function stringsOf(node: SyntaxNode): string[] {
	if (node.type === 'Comment') {
		return []
	}

	const fields = Object.entries<SyntaxNode | string | undefined>({ ...node })

	return fields.flatMap(([key, child]) => {
		if (child instanceof Object) {
			return commentKeys.has(key) ? [] : stringsOf(child)
		}

		return textKeys.has(key) ? [`${child}`] : []
	})
}

/*
 * Every string in a module: import paths (type imports too), literals, template pieces, markup text
 * and CSS values. Read from the syntax tree, so a comment that names a route is not one. Svelte's
 * parser reads TypeScript in a `<script>`, which covers the package's plain modules as well.
 */
function stringsIn(path: string): string[] {
	const code = readFileSync(path, 'utf8')

	return stringsOf(
		parse(path.endsWith('.svelte') ? code : `<script lang="ts">\n${code}\n</script>`, {
			modern: true,
		}),
	)
}

/* What ties the package at `folder` to the app, as `file: string`. */
function appTies(folder: string): string[] {
	return ['src', 'tests'].flatMap((part) =>
		readdirSync(join(folder, part), { recursive: true, encoding: 'utf8' })
			// This spec plants what it looks for
			.filter((file) => /\.(?:ts|js|svelte)$/u.test(file) && file !== 'conventions.spec.ts')
			.flatMap((file) => {
				const path = join(folder, part, file)
				const name = relative(folder, path)

				return stringsIn(path)
					.filter(
						(text) =>
							appModule.test(text) ||
							(text.startsWith('../') &&
								relative(folder, resolve(dirname(path), text)).startsWith('..')) ||
							(!testFile.test(name) &&
								!text.startsWith('@sousvide/player/') &&
								appRoute.test(text)),
					)
					.map((text) => `${name}: ${text}`)
			}),
	)
}

/* What the check finds in a throwaway package that holds `files`. */
function tiesOf(files: Record<string, string>): string[] {
	const folder = mkdtempSync(join(tmpdir(), 'player-conventions-'))

	try {
		mkdirSync(join(folder, 'src'))
		mkdirSync(join(folder, 'tests'))

		for (const [name, code] of Object.entries(files)) {
			writeFileSync(join(folder, name), code)
		}

		return appTies(folder)
	} finally {
		rmSync(folder, { recursive: true })
	}
}

describe('@sousvide/player conventions', () => {
	it('takes nothing from the app: no modules, no Astro, no routes', () => {
		expect(appTies(root)).toEqual([])
	})

	it.each([
		["import { db } from '#/db'", '#/db'],
		["import type { Video } from '#/lib/video'", '#/lib/video'],
		["export { db } from '@sousvide/app/db'", '@sousvide/app/db'],
		["const db = import('@sousvide/app')", '@sousvide/app'],
		["type Video = import('#/lib/video').Video", '#/lib/video'],
		["import { navigate } from 'astro:transitions/client'", 'astro:transitions/client'],
		["import { videoFactory } from '#tests/factories/video'", '#tests/factories/video'],
		["import { db } from '../../app/src/db'", '../../app/src/db'],
		["const answer = fetch('/api/watch/1')", '/api/watch/1'],
		// oxlint-disable-next-line eslint/no-template-curly-in-string -- The planted code is a template.
		['const url = `${location.origin}/player/${1}/sabr`', '/player/'],
	])('catches %s in a module and a component', (code, found) => {
		expect(
			tiesOf({
				'src/planted.ts': code,
				'src/planted.svelte': `<script lang="ts">\n${code}\n</script>`,
			}).toSorted(),
		).toEqual([`src/planted.svelte: ${found}`, `src/planted.ts: ${found}`])
	})

	it('catches a route in markup and in styles', () => {
		expect(
			tiesOf({
				'src/planted.svelte':
					'<img src="/api/poster" alt="" />\n<style>img { background: url(/player/glow); }</style>',
			}),
		).toEqual(['src/planted.svelte: url(/player/glow)', 'src/planted.svelte: /api/poster'])
	})

	it('leaves comments, the package itself and the routes specs stand in for alone', () => {
		expect(
			tiesOf({
				'src/noted.ts': "// Proxied by '/player/proxy'\nimport '@sousvide/player/playback'",
				'src/noted.svelte': "<!-- Asks '/api/watch' -->\n<p>Text</p>",
				'src/noted.spec.ts': "const url = '/player/proxy'",
				'tests/noted.ts': "const url = '/api/watch/1'",
			}),
		).toEqual([])
	})
})
