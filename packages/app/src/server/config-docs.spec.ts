import { file } from 'bun'
import { describe, expect, it } from 'bun:test'

import { UNDOCUMENTED_SETTINGS } from '#tests/helpers/undocumented-settings'

describe('config documentation', () => {
	it('every environment variable read by config has a reference table row', async () => {
		const [source, documentation] = await Promise.all([
			file(new URL('config.ts', import.meta.url)).text(),
			file(
				new URL('../../../website/content/en/reference/environment-variables.md', import.meta.url),
			).text(),
		])

		const uncommentedSource = source.replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, '')

		// Schema keys are env reads too: config validates a snapshot rather than reading each key.
		const schemaKeys = uncommentedSource.matchAll(
			/^\s*(?:'(?<single>[A-Z][A-Z0-9_]*)'|"(?<double>[A-Z][A-Z0-9_]*)"|(?<bare>[A-Z][A-Z0-9_]*))\s*:/gmu,
		)

		const directReads = uncommentedSource.matchAll(
			/\b(?:env|environment)(?:\.(?<property>[A-Z][A-Z0-9_]*)|\[['"](?<element>[A-Z][A-Z0-9_]*)['"]\])/gu,
		)

		const variables = new Set([
			...Array.from(
				schemaKeys,
				(match) => match.groups?.single ?? match.groups?.double ?? match.groups?.bare,
			),
			...Array.from(directReads, (match) => match.groups?.property ?? match.groups?.element),
		])

		const rows = new Set(
			Array.from(
				documentation.matchAll(/^\|\s*`(?<name>[A-Z][A-Z0-9_]*)`\s*\|/gmu),
				(match) => match.groups?.name,
			),
		)

		expect(variables.size).toBeGreaterThan(0)
		expect(
			[...variables].filter((name) => !rows.has(name) && !UNDOCUMENTED_SETTINGS.has(name ?? '')),
		).toEqual([])
	})
})
