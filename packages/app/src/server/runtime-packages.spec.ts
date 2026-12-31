import { file, Glob, write } from 'bun'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { copyRuntimePackages } from './runtime-packages'

const STORE = 'node_modules/.bun'

interface FakePackage {
	manifest?: object
	code?: string
	links?: string[]
}

describe('copyRuntimePackages', () => {
	let root: string
	let app: string
	let install: string
	let target: string

	/** Installs a package the way Bun's isolated linker does, with links to its dependencies next to it. */
	async function installPackage(
		name: string,
		{ manifest, code = '', links = [] }: FakePackage = {},
	): Promise<void> {
		const modules = join(install, STORE, `${name}@1.0.0/node_modules`)
		await write(join(modules, name, 'package.json'), JSON.stringify({ name, ...manifest }))
		await write(join(modules, name, 'index.js'), code)
		await write(join(modules, name, 'LICENSE'), `${name}'s license`)

		await Promise.all(
			links.map(async (link) =>
				symlink(`../../${link}@1.0.0/node_modules/${link}`, join(modules, link)),
			),
		)

		const appLink = join(install, 'packages/app/node_modules', name)
		await mkdir(dirname(appLink), { recursive: true })
		await symlink(join('../../..', STORE, `${name}@1.0.0/node_modules`, name), appLink)
	}

	async function copied(): Promise<string[]> {
		const packages = new Glob(`${STORE}/*/node_modules/*/index.js`).scan({ cwd: target, dot: true })
		const paths = await Array.fromAsync(packages)

		return paths.map((path) => path.split('/').at(-2) ?? '').toSorted()
	}

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'sousvide-runtime-packages-'))
		app = join(root, 'source')
		install = join(root, 'install')
		target = join(root, 'target')
		await write(join(app, 'src/start.ts'), "import './server/config'")
		await write(join(app, 'src/server/config.ts'), "import 'started'")
		await write(
			join(app, 'dist/server/chunks/page.mjs'),
			'await import(\'lazy\')\n(/* @__PURE__ */ __require())("required")',
		)
	})

	afterEach(async () => rm(root, { recursive: true, force: true }))

	it('copies what the app imports with its dependencies, and only the licenses of the rest', async () => {
		await installPackage('started', {
			manifest: {
				dependencies: { nested: '1.0.0' },
				optionalDependencies: { 'other-platform': '1.0.0' },
				peerDependencies: { peer: '1.0.0' },
				peerDependenciesMeta: { peer: { optional: true } },
			},
			code: "import 'nested'",
			links: ['nested', 'peer'],
		})
		await Promise.all(
			['nested', 'peer', 'lazy', 'required'].map(async (name) => installPackage(name)),
		)

		await copyRuntimePackages(app, install, target)

		expect(await copied()).toEqual(['lazy', 'nested', 'required', 'started'])
		expect(await file(join(target, 'licenses/peer@1.0.0/node_modules/peer/LICENSE')).text()).toBe(
			"peer's license",
		)
	})

	it('fails when a copied package needs one that is not copied', async () => {
		await Promise.all([
			installPackage('started', { code: "import 'undeclared'", links: ['undeclared'] }),
			...['undeclared', 'lazy', 'required'].map(async (name) => installPackage(name)),
		])

		// The bundler reports what it can't resolve in an AggregateError
		await expect(copyRuntimePackages(app, install, target)).rejects.toThrow('Bundle failed')
	})
})
