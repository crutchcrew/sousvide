import { $, file, write } from 'bun'
import { join } from 'node:path'

import { config } from '../config'
import { createPrivateDir } from '../private-storage'

const MIN_SECRET_LENGTH = 32

interface SecretSources {
	/** `SOUSVIDE_AUTH_SECRETS`. */
	configured?: readonly string[]
	/** Where `auth-secret` lives. */
	dataDir?: string
}

function secretFile(dataDir: string) {
	return file(join(dataDir, 'auth-secret'))
}

/**
 * The secrets this instance signs with: `SOUSVIDE_AUTH_SECRETS`, or the `auth-secret` file in the data
 * directory. Null when neither exists, so a caller such as the admin CLI can refuse to carry on
 * rather than invent a secret the running server wouldn't know. Importing this module has no side
 * effects.
 */
export async function readAuthSecrets({
	configured = config.authSecrets,
	dataDir = config.dataDir,
}: SecretSources = {}): Promise<readonly string[] | null> {
	if (configured.length > 0) {
		return configured
	}

	const source = secretFile(dataDir)

	if (await source.exists()) {
		// oxlint-disable-next-line unicorn/no-await-expression-member
		const secret = (await source.text()).trim()

		if (secret.length >= MIN_SECRET_LENGTH) {
			return [secret]
		}
	}

	return null
}

/** The configured secrets, or one generated into the data directory on first boot. Server startup only. */
export async function loadAuthSecrets(sources: SecretSources = {}): Promise<readonly string[]> {
	const existing = await readAuthSecrets(sources)

	if (existing !== null) {
		return existing
	}

	const secret = crypto.getRandomValues(new Uint8Array(32)).toBase64({
		alphabet: 'base64url',
		omitPadding: true,
	})

	const dataDir = sources.dataDir ?? config.dataDir
	const target = secretFile(dataDir)

	createPrivateDir(dataDir)
	// Write ignores `mode`, so create the file private before the secret goes in.
	await $`install -m 600 /dev/null ${target.name}`
	await write(target, secret)

	return [secret]
}

/** A key for one purpose, derived (HKDF-SHA-256) from an auth secret so the raw secret never keys anything. */
export async function deriveKey(secret: string, info: string): Promise<Uint8Array> {
	const encoder = new TextEncoder()

	const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, [
		'deriveBits',
	])

	const bits = await crypto.subtle.deriveBits(
		{ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(info) },
		material,
		256,
	)

	return new Uint8Array(bits)
}
