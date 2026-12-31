/*
 * Generates THIRD_PARTY_NOTICES.md at the repository root from the production dependencies of the app
 * and of the UI and player packages. `bun run notices` writes the file; `--check` fails when it is stale.
 */

import { argv, file, write } from 'bun'
import { realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

const check = argv.includes('--check')

const root = new URL('../../../', import.meta.url).pathname

const webDir = join(root, 'packages', 'app')

/* The workspace packages whose sources the app compiles into its build. */
const sourceDirs = [join(root, 'packages', 'ui'), join(root, 'packages', 'player')]

const outPath = join(root, 'THIRD_PARTY_NOTICES.md')

const packageJson = type({
	'[string]': 'unknown',
	'version?': 'string',
	'license?': 'string',
	'dependencies?': type({ '[string]': 'string' }).narrow((value) => !type.Array.allows(value)),
}).narrow((value) => !type.Array.allows(value))

async function readPkg(dir: string) {
	const pkg = packageJson(await file(join(dir, 'package.json')).json())
	invariant(!(pkg instanceof type.errors), () => `Invalid package.json in ${dir}`)

	return pkg
}

async function readFile(path: string): Promise<string | null> {
	try {
		return await file(path).text()
	} catch {
		return null
	}
}

async function findFile(dir: string, names: string[]): Promise<string | null> {
	for (const name of names) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		const text = await readFile(join(dir, name))

		if (text !== null) {
			return text
		}
	}

	return null
}

interface Entry {
	name: string
	version: string
	license: string
	licenseText: string | null
	noticeText: string | null
}

async function isDirectory(path: string): Promise<boolean> {
	try {
		const stats = await file(path).stat()

		return stats.isDirectory()
	} catch {
		return false
	}
}

/* Finds a package the way Node resolves it from `dir`, which also works in an isolated install. */
async function packageDirectory(name: string, dir: string): Promise<string | null> {
	const candidate = join(dir, 'node_modules', name)

	if (basename(dir) !== 'node_modules' && (await isDirectory(candidate))) {
		return realpath(candidate)
	}

	const parent = dirname(dir)

	return parent === dir ? null : packageDirectory(name, parent)
}

/* The `//` lines a source file starts with, as plain text. */
function leadingComment(source: string | null): string | null {
	return source?.match(/^(?:\/\/.*\n)+/u)?.[0].replaceAll(/^\/\/ ?/gmu, '') ?? null
}

/* It has no license file. Its own sources start with Buf's notice, and one from Google with a BSD license. */
async function protobufLicense(nmDir: string): Promise<string> {
	const [buf, google] = await Promise.all(
		['create.js', 'wire/varint.js'].map(async (path) =>
			leadingComment(await readFile(join(nmDir, 'dist/esm', path))),
		),
	)

	invariant(buf !== null && google !== null, 'The license notices of @bufbuild/protobuf moved')

	return `${buf}\nThe Apache License 2.0 is in this file in full, under the packages it alone applies to.\n\n---\n\n${google}`
}

async function collectEntry(name: string, from: string): Promise<Entry | null> {
	const nmDir = await packageDirectory(name, from)

	if (nmDir === null) {
		return null
	}

	const pkg = await readPkg(nmDir)

	const licenseText =
		(await findFile(nmDir, ['LICENSE', 'LICENSE.txt', 'LICENSE.md'])) ??
		(name === '@bufbuild/protobuf' ? await protobufLicense(nmDir) : null)

	const noticeText = await findFile(nmDir, ['NOTICE', 'NOTICE.txt', 'NOTICE.md'])

	return {
		name,
		version: pkg.version ?? 'unknown',
		license: pkg.license ?? 'unknown',
		licenseText,
		noticeText,
	}
}

/* Each direct dependency with the package it resolves from; a source package's own copy wins over the app's. */
const directDeps = new Map<string, string>()

const projectDirs = [webDir, ...sourceDirs]

const projectPkgs = await Promise.all(projectDirs.map(async (dir) => readPkg(dir)))

for (const [index, dir] of projectDirs.entries()) {
	const dependencies = projectPkgs[index]?.dependencies

	invariant(dependencies !== undefined, () => `${dir} must declare its runtime dependencies`)

	for (const [name, version] of Object.entries(dependencies)) {
		if (!version.startsWith('workspace:')) {
			directDeps.set(name, dir)
		}
	}
}

const entries: Entry[] = []

for (const [dep, packageDir] of [...directDeps].toSorted(([a], [b]) => a.localeCompare(b))) {
	// oxlint-disable-next-line eslint/no-await-in-loop
	const entry = await collectEntry(dep, packageDir)

	if (entry) {
		entries.push(entry)
	}
}

/*
 * Runtime dependencies of these packages: ArkType's, and those the build compiles into the server with youtubei.js.
 * Never list platform-specific packages: each machine installs only its own.
 */
const transitiveDeps = {
	arktype: ['@ark/schema', '@ark/util', 'arkregex'],
	'youtubei.js': ['@bufbuild/protobuf', 'meriyah'],
}

for (const [parent, deps] of Object.entries(transitiveDeps)) {
	// oxlint-disable-next-line eslint/no-await-in-loop
	const parentDir = await packageDirectory(parent, webDir)

	invariant(parentDir !== null, () => `${parent} is not installed`)

	for (const dep of deps) {
		if (!entries.some((e) => e.name === dep)) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			const entry = await collectEntry(dep, parentDir)

			if (entry) {
				entries.push(entry)
			}
		}
	}
}

// A development dependency whose runtime is compiled into the server bundle with the messages.
const paraglide = await collectEntry('@inlang/paraglide-js', webDir)

invariant(paraglide !== null, '@inlang/paraglide-js is not installed')

entries.push(paraglide)

// Bundled data files: not npm packages, so they carry their own license file.
const passwordLicense = await readFile(join(webDir, 'src/server/common-passwords.LICENSE'))

entries.push({
	name: 'SecLists xato-net-10-million-passwords-1000 (bundled data, src/server/common-passwords.txt)',
	version:
		'https://github.com/danielmiessler/SecLists/blob/master/Passwords/Common-Credentials/xato-net-10-million-passwords-1000.txt',
	license: 'MIT',
	licenseText: passwordLicense,
	noticeText: null,
})

// Sort for determinism.
entries.sort((a, b) => a.name.localeCompare(b.name))

function section(e: Entry): string {
	const lines: string[] = [
		`## ${e.name}`,
		'',
		`**Version:** ${e.version}  `,
		`**License:** ${e.license}`,
		'',
	]

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (e.licenseText) {
		lines.push('### License text', '', '```', e.licenseText.trimEnd())
		// oxlint-disable-next-line unicorn/prefer-single-call
		lines.push('```', '')
	}

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (e.noticeText) {
		lines.push('### NOTICE', '', '```', e.noticeText.trimEnd())
		// oxlint-disable-next-line unicorn/prefer-single-call
		lines.push('```', '')
	}

	return lines.join('\n')
}

const body = [
	'# Third-Party Notices',
	'',
	'sousvide uses the following third-party packages.',
	'Apache-2.0 packages include their full LICENSE text; those that also ship a NOTICE file include it below.',
	'Generated by `bun run notices` in `packages/app`. Do not edit by hand.',
	'',
	...entries.map((e) => section(e)),
].join('\n')

if (check) {
	const committed = await readFile(outPath)

	if (committed === null) {
		invariant.error('THIRD_PARTY_NOTICES.md does not exist. Run `bun run notices` in packages/app')
		exit(1)
	}

	if (committed !== body) {
		invariant.error('THIRD_PARTY_NOTICES.md is stale. Run `bun run notices` in packages/app')
		exit(1)
	}

	invariant.log('THIRD_PARTY_NOTICES.md is up to date.')
} else {
	await write(outPath, body)
	invariant.log('Wrote THIRD_PARTY_NOTICES.md')
}
