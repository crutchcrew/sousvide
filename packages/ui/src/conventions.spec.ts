import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const src = import.meta.dirname

const components = join(src, 'components')

function read(path: string): string {
	return readFileSync(path, 'utf8')
}

function filesOf(folder: string): string[] {
	return readdirSync(join(components, folder))
}

/* The `name` group of every match. */
function names(code: string, pattern: RegExp): string[] {
	return [...code.matchAll(pattern)].flatMap((match) => match.groups?.name ?? [])
}

/* The custom properties a stylesheet declares (`--name:`). */
function declared(css: string): string[] {
	return names(css, /(?<name>--[\w-]+)\s*:/gu)
}

const folders = readdirSync(components, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)

/* Every component and shared stylesheet, without examples, stories or specs. */
const stylesheets = [
	...folders.flatMap((folder) =>
		filesOf(folder)
			.filter((file) => /\.(?:astro|svelte|css)$/u.test(file) && !file.includes('.example.'))
			.map((file) => join(components, folder, file)),
	),
	...readdirSync(join(src, 'styles'))
		.filter((file) => file.endsWith('.css'))
		.map((file) => join(src, 'styles', file)),
].map((path) => relative(src, path))

const palette =
	/\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|shadow|decoration|divide|placeholder|caret|accent|inset-ring|ring-offset)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b/u

/*
 * Plain CSS reads tokens with var(). Tailwind emits a `@theme` token when something references it,
 * but never one from `@theme inline`, so those (and typos) would silently resolve to nothing.
 */
const theme = read(join(src, 'theme.css'))

const inline = new Set(
	[...theme.matchAll(/@theme inline \{(?<block>[\s\S]*?)\n\}/gu)].flatMap((match) =>
		declared(match.groups?.block ?? ''),
	),
)

/* Tailwind's defaults, without the namespaces the theme clears (`--color-*: initial`, …). */
const cleared = names(theme, /(?<name>--[\w-]+-)\*:\s*initial/gu)

const tailwind = declared(read(join(src, '../node_modules/tailwindcss/theme.css'))).filter(
	(name) => !cleared.some((prefix) => name.startsWith(prefix)),
)

const available = new Set([...declared(theme), ...tailwind].filter((name) => !inline.has(name)))

describe('@sousvide/ui conventions', () => {
	it.each(folders)('%s has an index, one example and one stories file', (folder) => {
		const files = filesOf(folder)

		expect(files).toContain('index.ts')
		expect(files.filter((file) => file.endsWith('.example.astro'))).toHaveLength(1)
		expect(files.filter((file) => file.endsWith('.stories.ts'))).toHaveLength(1)
	})

	it.each(folders)('%s/index.ts only re-exports', (folder) => {
		const lines = read(join(components, folder, 'index.ts'))
			.split('\n')
			.filter((line) => line.trim() !== '')

		for (const line of lines) {
			expect(line).toMatch(/^export (?:type )?\{ [^}]+ \} from '\.\/[\w.-]+'$/u)
		}
	})

	it.each(folders)('%s imports other folders through their index', (folder) => {
		for (const file of filesOf(folder)) {
			const code = read(join(components, folder, file))

			for (const match of code.matchAll(/from '(?<path>\.\.\/[^']+)'/gu)) {
				expect(match.groups?.path).toMatch(
					/^\.\.\/[\w-]+$|^\.\.\/\.\.\/(?:lib|styles|stories)\/|^\.\.\/\.\.\/format$/u,
				)
			}
		}
	})

	it.each(folders)('%s uses only the theme palette', (folder) => {
		for (const file of filesOf(folder)) {
			expect(read(join(components, folder, file))).not.toMatch(palette)
		}
	})

	it.each(stylesheets)('%s reads only emitted tokens', (path) => {
		const code = read(join(src, path))

		const local = new Set([
			...declared(code),
			...names(code, /style:(?<name>--[\w-]+)/gu),
			...names(code, /'(?<name>--[\w-]+)'/gu),
		])

		/* A var() with a fallback is an optional input, set by a caller or a parent. */
		const missing = names(code, /var\((?<name>--[\w-]+)\)/gu).filter(
			(name) => !available.has(name) && !local.has(name),
		)

		expect(missing).toEqual([])
	})
})
