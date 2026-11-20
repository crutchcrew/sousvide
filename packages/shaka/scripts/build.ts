import { $, argv, file, write } from 'bun'
import { join } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { rolldown, type Plugin } from 'rolldown'

import { collapsibleNamespaces } from './lib/collapse.ts'
import { collectEnums, type Enums } from './lib/enums.ts'
import { fetchShaka, upstreamVersion } from './lib/fetch.ts'
import { googPlugin } from './lib/goog-plugin.ts'
import { patchShaka } from './lib/patch.ts'
import { PUBLISHED_NAME } from './lib/published.ts'
import {
	danglingReferences,
	entryNamespaces,
	indexSources,
	type SourceIndex,
} from './lib/sources.ts'
import { checkStubs, stubPaths } from './lib/stubs.ts'
import { DEFINES, EXCLUDE, MANGLE_PRIVATES, RESERVED_PRIVATES, STUBS } from './lib/variant.ts'

const OUT = join(import.meta.dir, '..', 'dist')

const ENTRY = '\0shaka-entry'

function entryPlugin(
	index: SourceIndex,
	namespaces: readonly string[],
	exportShaka: boolean,
): Plugin {
	const files = [
		...new Set(
			namespaces.flatMap((ns) => {
				const path = index.fileOf(ns)

				return path === undefined ? [] : [path]
			}),
		),
	]

	const code =
		files.map((f) => `import ${JSON.stringify(f)};\n`).join('') +
		(exportShaka ? `import { shaka } from 'goog-shim';\nexport default shaka;\n` : '')

	return {
		name: 'shaka-entry',
		resolveId: (source) => (source === ENTRY ? ENTRY : undefined),
		load: (id) => (id === ENTRY ? code : undefined),
	}
}

const LEGAL_COMMENT = /\/\*[!*](?:(?!\*\/)[\s\S])*?@license(?:(?!\*\/)[\s\S])*\*\//gu

interface LegalBanner {
	plugin: Plugin
	banner: () => string
}

/* Rolldown keeps a file's `@license` comment once per file, hundreds of copies of the same notice.
 * Collect each distinct notice once and emit them as a banner instead. */
function legalBanner(): LegalBanner {
	const notices = new Map<string, string>()

	return {
		plugin: {
			name: 'legal-banner',
			transform(code) {
				for (const [notice] of code.matchAll(LEGAL_COMMENT)) {
					const key = notice.replaceAll(/[\s*/]+/gu, ' ')

					if (!notices.has(key)) {
						notices.set(key, notice)
					}
				}

				return null
			},
		},
		banner: () => `${[...notices.values()].join('\n')}\n`,
	}
}

interface Output {
	index: SourceIndex
	namespaces: readonly string[]
	/** The file's name in dist/. */
	output: string
	extraDefines: Record<string, string>
	exportShaka: boolean
	enums: Enums
	collapsible: ReadonlySet<string>
	mangleCache?: Record<string, string | false>
}

async function bundle({
	index,
	namespaces,
	output,
	extraDefines,
	exportShaka,
	enums,
	collapsible,
	mangleCache = {},
}: Output): Promise<Record<string, string | false>> {
	const dangling = danglingReferences(index, namespaces)

	if (dangling.size > 0) {
		const lines = [...dangling].map(([ns, files]) => `  ${ns} <- ${files.join(', ')}`)
		throw new Error(
			`${output}: kept code uses namespaces that are not bundled:\n${lines.join('\n')}`,
		)
	}

	const legal = legalBanner()

	const build = await rolldown({
		input: ENTRY,
		platform: 'browser',
		tsconfig: false,
		plugins: [
			entryPlugin(index, namespaces, exportShaka),
			googPlugin({ index, constants: DEFINES, defines: extraDefines, enums, collapsible }),
			legal.plugin,
		],
		transform: { target: 'es2021' },
		treeshake: {
			moduleSideEffects: true,
			/* Closure ADVANCED assumes getters are pure; Shaka's bare reads are typedef declarations
			 * (`foo.Bar;`) and `const X = shaka.util.Y` aliases left unused once logging is gone. */
			propertyReadSideEffects: false,
		},
		logLevel: 'warn',
	})

	const { mangleCache: cache = {} } = await build.write({
		file: join(OUT, output),
		format: 'esm',
		minify: {
			compress: true,
			mangle: true,
			mangleProps: {
				include: MANGLE_PRIVATES,
				reserved: [...RESERVED_PRIVATES],
				cache: mangleCache,
			},
		},
		comments: { legal: false },
		// After minify, which would strip it
		postBanner: legal.banner,
		sourcemap: exportShaka,
	})

	await build.close()

	return cache
}

export async function buildShaka(version: string): Promise<void> {
	const upstream = upstreamVersion(version)
	const pristine = await fetchShaka(upstream)
	const root = await patchShaka(pristine)
	const index = await indexSources(root, stubPaths(STUBS))
	await $`rm -rf ${OUT}`
	await $`mkdir -p ${OUT}`

	const versionDefine = { 'shaka.Player.version': JSON.stringify(`v${upstream}`) }
	const mainEntries = await entryNamespaces(root, EXCLUDE)
	const workerEntries = await entryNamespaces(root, EXCLUDE, 'transmuxer_worker.uncompiled.js')
	await checkStubs({
		shakaRoot: root,
		index,
		stubs: STUBS,
		namespaces: [...mainEntries, ...workerEntries],
	})
	const sources = await Promise.all(index.files().map(async (path) => file(path).text()))
	const enums = collectEnums(sources)
	const collapsible = collapsibleNamespaces(index, sources)

	const mangleCache = await bundle({
		index,
		namespaces: mainEntries,
		output: 'index.js',
		extraDefines: versionDefine,
		exportShaka: true,
		enums,
		collapsible,
	})

	// Same names in both outputs, in case a private ever crosses postMessage
	await bundle({
		index,
		namespaces: workerEntries,
		output: 'transmuxer-worker.js',
		extraDefines: versionDefine,
		exportShaka: false,
		enums,
		collapsible,
		mangleCache,
	})

	// The patched copy leaves out upstream's prebuilt `dist/`.
	const dts = await file(join(pristine, 'dist', 'shaka-player.compiled.d.ts')).text()
	await write(join(OUT, 'index.d.ts'), `${dts}\nexport default shaka;\n`)
	await write(join(OUT, 'LICENSE'), file(join(root, 'LICENSE')))
	await write(join(OUT, 'README.md'), file(join(import.meta.dir, '..', 'npm-readme.md')))
	await write(
		join(OUT, 'package.json'),
		`${JSON.stringify(
			{
				name: PUBLISHED_NAME,
				version,
				description: 'UI-less Shaka Player (DASH, HLS, SABR) built with Rolldown',
				license: 'Apache-2.0',
				keywords: ['shaka-player', 'dash', 'hls', 'sabr', 'youtube', 'video', 'player'],
				homepage: 'https://github.com/crutchcrew/sousvide/tree/main/packages/shaka#readme',
				bugs: { url: 'https://github.com/crutchcrew/sousvide/issues' },
				type: 'module',
				exports: {
					'.': { types: './index.d.ts', default: './index.js' },
					'./transmuxer-worker': './transmuxer-worker.js',
				},
				repository: {
					type: 'git',
					url: 'git+https://github.com/crutchcrew/sousvide.git',
					directory: 'packages/shaka',
				},
				publishConfig: { access: 'public' },
			},
			null,
			'\t',
		)}\n`,
	)
}

if (import.meta.main) {
	const version = argv.at(2)

	if (version === undefined || version === '') {
		throw new Error('usage: bun scripts/build.ts <shaka-player version>[-r<N>]')
	}

	await buildShaka(version)
	invariant.log(`built ${PUBLISHED_NAME}@${version} -> ${OUT}`)
}
