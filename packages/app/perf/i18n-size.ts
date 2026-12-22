/*
 * What the i18n spike's island (#56) ships with 2 and with 10 languages. Builds the whole app once per
 * catalog and leaves the 2-language build in `dist/`. Run: `bun run perf:i18n`.
 */
import { $, file, gzipSync, Transpiler, write } from 'bun'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'

import settings from '../project.inlang/settings.json'
import extraLocales from './i18n-locales.json'
import { withPerfServer } from './server'

const app = join(import.meta.dirname, '..')

const variants = ['props', 'paraglide', 'dictionary'] as const

/** A catalog in the git-ignored `.cache/`: the committed languages plus `extra` ones from i18n-locales.json. */
async function writeProject(extra: readonly string[]): Promise<string> {
	const directory = join(app, '.cache/i18n-size')
	await $`rm -rf ${directory} && mkdir -p ${directory}/messages`
	await $`cp messages/en.json messages/ru.json ${directory}/messages/`.cwd(app)
	await $`cp -R project.inlang ${directory}/`.cwd(app)

	await Promise.all(
		Object.entries(extraLocales)
			.filter(([locale]) => extra.includes(locale))
			.map(async ([locale, messages]) =>
				write(join(directory, `messages/${locale}.json`), JSON.stringify(messages)),
			),
	)
	await write(
		join(directory, 'project.inlang/settings.json'),
		JSON.stringify({
			...settings,
			locales: [...settings.locales, ...extra],
			modules: settings.modules.map((path) => path.replace('./', '../../')),
		}),
	)

	return join(directory, 'project.inlang')
}

/** Every module the island loads before it hydrates, by file name: its component's and Svelte's renderer's. */
async function islandModules(tag: string): Promise<Map<string, string>> {
	const directory = join(app, 'dist/client/_astro')

	const entries = ['component-url', 'renderer-url'].map((attribute) => {
		const url = new RegExp(` ${attribute}="/_astro/([^"]+)"`, 'u').exec(tag)?.[1]
		invariant(url !== undefined, `No ${attribute} on the island`)

		return url
	})

	const transpiler = new Transpiler({ loader: 'js' })
	const modules = new Map<string, string>()
	const pending = [...entries]

	for (const name of pending) {
		if (!modules.has(name)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- the next modules are found in this one
			const source = await file(join(directory, name)).text()
			modules.set(name, source)

			for (const { kind, path } of transpiler.scanImports(source)) {
				if (kind === 'import-statement') {
					pending.push(path.replace('./', ''))
				}
			}
		}
	}

	return modules
}

function size(sources: Iterable<string>) {
	let raw = 0
	let gzip = 0

	for (const source of sources) {
		raw += new TextEncoder().encode(source).length
		gzip += gzipSync(source).length
	}

	return { raw, gzip }
}

async function islandTag(baseURL: string, variant: string): Promise<string> {
	const response = await fetch(`${baseURL}/spike/i18n?strings=${variant}`, {
		headers: { 'Accept-Language': 'ru' },
	})

	const html = await response.text()
	const tags = html.match(/<astro-island[^>]*>/gu) ?? []
	const tag = tags.find((candidate) => candidate.includes(`/queue-${variant}.`))
	invariant(tag !== undefined, `No ${variant} island in the page`)

	return tag
}

async function measure(extra: readonly string[]) {
	const project = await writeProject(extra)
	await $`I18N_SPIKE_PROJECT=${project} bun --bun astro build`.cwd(app).quiet()

	const languages = settings.locales.length + extra.length
	await withPerfServer(async (baseURL) => {
		const shared = await islandModules(await islandTag(baseURL, 'props'))

		for (const variant of variants) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one line of the report at a time
			const tag = await islandTag(baseURL, variant)
			// oxlint-disable-next-line eslint/no-await-in-loop -- one line of the report at a time
			const modules = await islandModules(tag)
			const total = size(modules.values())

			// What this way of getting strings adds: modules the props island doesn't load
			const own = size([...modules].flatMap(([name, source]) => (shared.has(name) ? [] : [source])))

			const html = size([tag])

			invariant.log(
				`${languages} languages, ${variant}: ${total.raw} B, ${total.gzip} B gzip of JavaScript; not shared with props: ${own.raw} B, ${own.gzip} B gzip; island tag in the Russian page: ${html.raw} B, ${html.gzip} B gzip`,
			)
		}

		const own = size(
			[...shared].flatMap(([name, source]) => (name.startsWith('queue-props.') ? [source] : [])),
		)

		invariant.log(`${languages} languages, props entry alone: ${own.raw} B, ${own.gzip} B gzip`)
	})
}

await measure(Object.keys(extraLocales))

await measure([])
