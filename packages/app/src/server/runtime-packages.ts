import { build, file, Glob, resolveSync } from 'bun'
import { cp, exists, realpath } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { join, relative } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

const APP = 'packages/app'

/** The app's code in the image, besides the start wrapper and what that imports. */
const BUILT_CODE = new Glob('dist/{server,cli}/**/*.{js,mjs}')

/** How the build writes a `require` it leaves in an ES module; Bun's bundler doesn't follow it. */
const LEFTOVER_REQUIRE = /__require(?:\(\)\))?\("(?<path>[^"]+)"\)/gu

/** Sharp's builds for glibc. The image is Alpine, which loads the musl ones, and Bun installs both. */
const GLIBC_PACKAGE = /^@img\/sharp-(?:libvips-)?linux-/u

const LICENSE_FILE = /\/(?:licen[cs]e|notice|copying)(?:-\w+)?(?:\.(?:md|txt))?$/iu

const versions = type({ '[string]': 'string' })

const packageJson = type({
	'dependencies?': versions,
	'optionalDependencies?': versions,
	'peerDependencies?': versions,
	'peerDependenciesMeta?': { '[string]': { 'optional?': 'boolean' } },
})

/**
 * The packages that the app's code imports, static or dynamic. Throws unless they, and everything they import,
 * resolve from the install at `root`.
 */
async function importedPackages(app: string, root: string): Promise<Set<string>> {
	const packages = new Set<string>()
	const built = await Array.fromAsync(BUILT_CODE.scan({ cwd: app, absolute: true }))
	invariant(built.length > 0, 'The app is not built')
	const entrypoints = [join(app, 'src/start.ts'), ...built]

	function resolvePackage(path: string): { path: string } | undefined {
		if (isBuiltin(path)) {
			return undefined
		}

		packages.add(path.split('/', path.startsWith('@') ? 2 : 1).join('/'))

		return { path: resolveSync(path, join(root, APP)) }
	}

	const sources = await Promise.all(entrypoints.map(async (path) => file(path).text()))

	for (const match of sources.join('\n').matchAll(LEFTOVER_REQUIRE)) {
		resolvePackage(match.groups?.path ?? '')
	}

	// Bundled in memory only to follow every import, down to the packages' own
	await build({
		entrypoints,
		target: 'bun',
		plugins: [
			{
				name: 'resolve-from-install',
				setup(builder) {
					builder.onResolve({ filter: /^[^./]/u }, ({ path, importer }) =>
						importer.startsWith(app) ? resolvePackage(path) : undefined,
					)
				},
			},
		],
	})

	return packages
}

/**
 * Copies the packages that the built app at `app` imports, and their dependencies, from the isolated install at
 * `install` to `target`. The build compiled whatever it needs of the others into `dist`, so of those only the
 * license files are copied, to `licenses`.
 */
export async function copyRuntimePackages(
	app: string,
	install: string,
	target: string,
): Promise<void> {
	const [source, root] = await Promise.all([realpath(app), realpath(install)])
	const kept = new Set<string>()

	async function copy(path: string, to = relative(root, path)): Promise<void> {
		await cp(path, join(target, to), { recursive: true, verbatimSymlinks: true })
	}

	async function keep(link: string): Promise<void> {
		const [directory] = await Promise.all([realpath(link), copy(link)])

		if (kept.has(directory)) {
			return
		}

		kept.add(directory)
		await copy(directory)

		const manifest = packageJson.assert(await file(join(directory, 'package.json')).json())
		const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } = manifest
		const names = Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })
		// The install links a package's dependencies next to it, and a workspace package's inside it
		const store = directory.lastIndexOf('/node_modules/')
		const modules = store === -1 ? directory : directory.slice(0, store)

		await Promise.all(
			names.map(async (name) => {
				const dependency = join(modules, 'node_modules', name)

				const otherPlatform =
					GLIBC_PACKAGE.test(name) ||
					(optionalDependencies?.[name] !== undefined && !(await exists(dependency)))

				if (!otherPlatform && peerDependenciesMeta?.[name]?.optional !== true) {
					await keep(dependency)
				}
			}),
		)
	}

	const packages = await importedPackages(source, root)

	await Promise.all([...packages].map(async (name) => keep(join(root, APP, 'node_modules', name))))

	const store = join(root, 'node_modules/.bun')
	const files = await Array.fromAsync(new Glob('**/*').scan({ cwd: store }))

	const licenses = files.filter(
		(path) =>
			LICENSE_FILE.test(path) &&
			![...kept].some((directory) => join(store, path).startsWith(`${directory}/`)),
	)

	await Promise.all(licenses.map(async (path) => copy(join(store, path), join('licenses', path))))

	// The copy is complete only if everything resolves from it too
	await importedPackages(source, target)
}
