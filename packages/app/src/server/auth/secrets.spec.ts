import { $, file, write } from 'bun'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'

import { deriveKey, loadAuthSecrets, readAuthSecrets } from './secrets'

const configuredSecret = 'c'.repeat(32)

const storedSecret = 's'.repeat(40)

async function makeTempDir(): Promise<string> {
	const output = await $`mktemp -d`.text()

	return output.trim()
}

describe('auth secrets', () => {
	let dataDir: string

	beforeAll(async () => {
		dataDir = await makeTempDir()
	})

	afterAll(async () => {
		await $`rm -rf ${dataDir}`
	})

	describe('readAuthSecrets', () => {
		it('prefers the configured secrets over the file', async () => {
			await write(join(dataDir, 'auth-secret'), storedSecret)

			expect(await readAuthSecrets({ configured: [configuredSecret], dataDir })).toEqual([
				configuredSecret,
			])
			expect(await readAuthSecrets({ configured: [], dataDir })).toEqual([storedSecret])
		})

		it('returns null and writes nothing when there is neither configuration nor a usable file', async () => {
			const empty = await makeTempDir()

			expect(await readAuthSecrets({ configured: [], dataDir: empty })).toBeNull()
			await write(join(empty, 'auth-secret'), 'too short')
			expect(await readAuthSecrets({ configured: [], dataDir: empty })).toBeNull()
			const kept = await file(join(empty, 'auth-secret')).text()
			expect(kept).toBe('too short')
			await $`rm -rf ${empty}`
		})
	})

	describe('loadAuthSecrets', () => {
		it('generates a private secret file only when nothing exists, then reuses it', async () => {
			const fresh = await makeTempDir()
			const [generated] = await loadAuthSecrets({ configured: [], dataDir: fresh })

			expect(generated.length).toBeGreaterThanOrEqual(32)
			const stored = file(join(fresh, 'auth-secret'))
			const { mode } = await stored.stat()
			expect(await stored.text()).toBe(generated)
			expect(mode % 0o1000).toBe(0o600)
			expect(await loadAuthSecrets({ configured: [], dataDir: fresh })).toEqual([generated])
			await $`rm -rf ${fresh}`
		})
	})

	describe('deriveKey', () => {
		it('is deterministic per secret and purpose, and differs between purposes and secrets', async () => {
			const [one, again, other, another] = await Promise.all([
				deriveKey(configuredSecret, 'sousvide invite code v1'),
				deriveKey(configuredSecret, 'sousvide invite code v1'),
				deriveKey(configuredSecret, 'sousvide invidious media v1'),
				deriveKey(storedSecret, 'sousvide invite code v1'),
			])

			expect(one).toHaveLength(32)
			expect(again).toEqual(one)
			expect(other).not.toEqual(one)
			expect(another).not.toEqual(one)
		})
	})
})
