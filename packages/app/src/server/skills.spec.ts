import { file, fileURLToPath, Glob, YAML } from 'bun'
import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { UNDOCUMENTED_SETTINGS } from '#tests/helpers/undocumented-settings'

const repositoryRoot = new URL('../../../../', import.meta.url)

const skillsDirectory = fileURLToPath(new URL('skills/', repositoryRoot))

const ENVIRONMENT_REFERENCE = 'sousvide-configure/references/environment.md'

/* The agentskills.io frontmatter fields sousvide uses, with their length limits. */
const frontmatterSchema = type({
	name: '1 <= string <= 64',
	description: '1 <= string <= 1024',
	'compatibility?': '1 <= string <= 500',
	'metadata?': 'Record<string, string>',
})

async function skillFiles(pattern: string): Promise<string[]> {
	const paths = await Array.fromAsync(new Glob(pattern).scan({ cwd: skillsDirectory }))

	return paths
}

async function readSkillFile(relativePath: string): Promise<string> {
	const text = await file(`${skillsDirectory}${relativePath}`).text()

	return text
}

/* Every variable the schema validates, plus the ones `config.ts` reads off the environment directly. */
async function configVariables(): Promise<Set<string>> {
	const source = await file(new URL('config.ts', import.meta.url)).text()
	const uncommentedSource = source.replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, '')

	const schemaKeys = uncommentedSource.matchAll(
		/^\s*(?:'(?<single>[A-Z][A-Z0-9_]*)'|"(?<double>[A-Z][A-Z0-9_]*)"|(?<bare>[A-Z][A-Z0-9_]*))\s*:/gmu,
	)

	const directReads = uncommentedSource.matchAll(
		/\b(?:env|environment)(?:\.(?<property>[A-Z][A-Z0-9_]*)|\[['"](?<element>[A-Z][A-Z0-9_]*)['"]\])/gu,
	)

	return new Set([
		...Array.from(
			schemaKeys,
			(match) => match.groups?.single ?? match.groups?.double ?? match.groups?.bare ?? '',
		),
		...Array.from(directReads, (match) => match.groups?.property ?? match.groups?.element ?? ''),
	])
}

/* Variables that `compose.yaml` substitutes and the Dockerfile sets, which the deploy docs name. */
async function deploymentVariables(): Promise<Set<string>> {
	const [compose, dockerfile] = await Promise.all([
		file(new URL('compose.yaml', repositoryRoot)).text(),
		file(new URL('Dockerfile', repositoryRoot)).text(),
	])

	return new Set([
		...Array.from(
			compose.matchAll(/\$\{(?<name>[A-Z][A-Z0-9_]*)/gu),
			(match) => match.groups?.name ?? '',
		),
		...Array.from(
			dockerfile.matchAll(/^ENV (?<name>[A-Z][A-Z0-9_]*)=/gmu),
			(match) => match.groups?.name ?? '',
		),
	])
}

/* Names that look like an environment variable: SNAKE_CASE, `CODE_SPAN`ned words and `NAME=` assignments. */
function mentionedVariables(text: string): Set<string> {
	const patterns = [
		/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/gu,
		/`(?<span>[A-Z][A-Z0-9]{2,})`/gu,
		/\b(?<assigned>[A-Z][A-Z0-9]{2,})=/gu,
	]

	return new Set(
		patterns.flatMap((pattern) =>
			Array.from(
				text.matchAll(pattern),
				(match) => match.groups?.span ?? match.groups?.assigned ?? match[0],
			),
		),
	)
}

describe('agent skills', () => {
	it('requires valid frontmatter in every skill', async () => {
		const manifests = await skillFiles('*/SKILL.md')

		expect(manifests.length).toBeGreaterThan(0)

		for (const manifest of manifests) {
			const directory = manifest.slice(0, -'/SKILL.md'.length)
			// oxlint-disable-next-line no-await-in-loop -- Few files; the failure message names the skill.
			const content = await readSkillFile(manifest)
			const frontmatter = /^---\n(?<yaml>[\s\S]*?)\n---\n/u.exec(content)?.groups?.yaml
			expect(frontmatter, `${manifest} starts with frontmatter`).toBeDefined()

			const parsed = frontmatterSchema.assert(YAML.parse(frontmatter ?? ''))

			expect(parsed.name, manifest).toBe(directory)
			expect(directory, manifest).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)

			expect(content.split('\n').length, `${manifest} stays under 500 lines`).toBeLessThan(500)
		}
	})

	it('ships the same Compose settings in the deploy skill as in the repository', async () => {
		const [repository, template] = await Promise.all([
			file(new URL('compose.yaml', repositoryRoot)).text(),
			readSkillFile('sousvide-deploy/assets/compose.yaml'),
		])

		// Comments differ on purpose; the services, ports, volumes and environment must not
		expect(YAML.parse(template)).toEqual(YAML.parse(repository))
	})

	it('finds every file a SKILL.md points to', async () => {
		const manifests = await skillFiles('*/SKILL.md')
		const missing: string[] = []

		for (const manifest of manifests) {
			const directory = manifest.slice(0, -'SKILL.md'.length)
			// oxlint-disable-next-line no-await-in-loop -- Few files.
			const content = await readSkillFile(manifest)

			for (const match of content.matchAll(
				/(?<![\w./-])(?:(?<skill>sousvide-[a-z]+)\/)?(?<path>(?:scripts|references|assets)\/[\w.-]+)/gu,
			)) {
				const target = `${match.groups?.skill ?? directory.slice(0, -1)}/${match.groups?.path}`

				// oxlint-disable-next-line no-await-in-loop -- Few files.
				if (!(await file(`${skillsDirectory}${target}`).exists())) {
					missing.push(`${manifest}: ${match[0]}`)
				}
			}
		}

		expect(missing).toEqual([])
	})

	it('documents every config variable in the environment reference', async () => {
		const [variables, reference] = await Promise.all([
			configVariables(),
			readSkillFile(ENVIRONMENT_REFERENCE),
		])

		const rows = new Set(
			Array.from(
				reference.matchAll(/^\|\s*`(?<name>[A-Z][A-Z0-9_]*)`\s*\|/gmu),
				(match) => match.groups?.name,
			),
		)

		expect(variables.size).toBeGreaterThan(0)
		expect(
			[...variables].filter((name) => !rows.has(name) && !UNDOCUMENTED_SETTINGS.has(name)),
		).toEqual([])
	})

	it('names only environment variables that exist', async () => {
		const [known, deployment, paths] = await Promise.all([
			configVariables(),
			deploymentVariables(),
			skillFiles('**/*.{md,sh,yaml}'),
		])

		const allowed = new Set([...known, ...deployment])
		const unknown: string[] = []

		for (const path of paths) {
			// oxlint-disable-next-line no-await-in-loop -- Few files.
			const text = await readSkillFile(path)

			for (const name of mentionedVariables(text)) {
				if (!allowed.has(name)) {
					unknown.push(`${path}: ${name}`)
				}
			}
		}

		expect(paths.length).toBeGreaterThan(0)
		expect(unknown).toEqual([])
	})
})
