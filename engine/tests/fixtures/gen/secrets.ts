import { write } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type } from 'arktype'

import { deriveKey, readAuthSecrets } from '../../../../packages/app/src/server/auth/secrets'
import { configSchema } from '../../../../packages/app/src/server/config'
import { SECRETS, sha256Hex, GENERATED_BY, writeFixture } from './common'

const SECRET_ENV_CASES = [
	'',
	'a'.repeat(32),
	'a'.repeat(31),
	` ${'a'.repeat(32)} , ${'b'.repeat(32)} `,
	`${'a'.repeat(32)},,${'b'.repeat(32)},`,
	`${'a'.repeat(32)},short`,
	'é'.repeat(31),
	'é'.repeat(32),
	'\u{1F600}'.repeat(16),
	'\u{1F600}'.repeat(15),
	` ${'a'.repeat(32)}　`,
	`﻿${'c'.repeat(32)}`,
	`\u0085${'c'.repeat(31)}`,
	' , ',
]

const TRUST_ENV_CASES = [
	'',
	'10.0.0.1',
	'10.0.0.0/8',
	'10.0.0.0/08',
	'10.0.0.0/33',
	'10.0.0.0/32',
	'10.0.0.0/0',
	'010.0.0.1',
	'10.0.0.256',
	'10.0.0',
	'::1',
	'::1/128',
	'::1/129',
	'fd00::/8',
	'fe80::1%eth0',
	'::ffff:10.0.0.1',
	'::ffff:10.0.0.0/104',
	'2001:DB8::/32',
	'1:2:3:4:5:6:7::',
	'::1:2:3:4:5:6:7',
	'1:2:3:4:5:6:7:8:9',
	'1::2::3',
	'10.0.0.1, ::1 ,,192.168.0.0/16',
	'10.0.0.1,garbage',
	'localhost',
	'10.0.0.1/',
	'/8',
	'10.0.0.1/8/8',
	'0.0.0.0/0',
	'::/0',
	'1.2.3.4/+8',
	'1.2.3.4/ 8',
	'::ffff:1.2.3.4',
	'::1.2.3.4',
	'1:2:3:4:5:6:1.2.3.4',
	'1:2:3:4:5:6:7:1.2.3.4',
	'::ffff:01.2.3.4',
	'00001::',
	'0001::',
]

const DAILY_BYTES_ENV_CASES = [
	'',
	'1',
	'1000',
	'53687091200',
	'0',
	'-1',
	'-0',
	'01',
	'1.5',
	'1e3',
	' 1',
	'1 ',
	'+1',
	'0x10',
	'abc',
	'9007199254740991',
	'9007199254740992',
	'99999999999999999999',
]

const FILE_CASES = [
	SECRETS.generated,
	`${SECRETS.generated}\n`,
	`\n\t ${SECRETS.generated} \r\n`,
	`﻿${SECRETS.generated}`,
	`\u0085${SECRETS.generated}`,
	'a'.repeat(31),
	`${'a'.repeat(31)}\n`,
	'é'.repeat(32),
	'',
	`${SECRETS.generated}\n${SECRETS.primary}`,
]

const HKDF_INFOS = ['refresh-successor', 'sousvide invidious media v1', 'sousvide airplay v1']

type EnvKey = 'SOUSVIDE_AUTH_SECRETS' | 'SOUSVIDE_PROXY_DAILY_BYTES' | 'SOUSVIDE_TRUST_PROXY'

type Config = typeof configSchema.infer

/** How the config schema reads `value` for `key`: its parsed value, or an error. */
function envResult<K extends EnvKey>(key: K, value: string): { ok: Config[K] } | { error: true } {
	// The app reads the snapshot without empty values, so `''` means unset.
	const result = configSchema(value === '' ? {} : { [key]: value })

	if (result instanceof type.errors) {
		return { error: true }
	}

	return { ok: result[key] }
}

/** Secret sources: the env list, the `auth-secret` file, the key ids and the HKDF keys. */
export async function secretFixtures(): Promise<void> {
	const dir = await mkdtemp(join(tmpdir(), 'sousvide-fixtures-'))
	const files = []

	try {
		for (const contents of FILE_CASES) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one file, rewritten per case
			await write(join(dir, 'auth-secret'), contents)
			// oxlint-disable-next-line eslint/no-await-in-loop -- one file, rewritten per case
			files.push({ contents, result: await readAuthSecrets({ configured: [], dataDir: dir }) })
		}

		await rm(join(dir, 'auth-secret'))

		const missing = await readAuthSecrets({ configured: [], dataDir: dir })
		const configured = await readAuthSecrets({ configured: [SECRETS.other], dataDir: dir })

		files.push(
			{ contents: null, result: missing },
			{ contents: 'configured wins', configured: [SECRETS.other], result: configured },
		)
	} finally {
		await rm(dir, { recursive: true, force: true })
	}

	const derived = []

	for (const secret of Object.values(SECRETS)) {
		for (const info of HKDF_INFOS) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- a handful of derivations
			const key = await deriveKey(secret, info)

			derived.push({ secret, info, key: key.toHex() })
		}
	}

	await writeFixture(
		'secrets',
		JSON.stringify(
			{
				generatedBy: GENERATED_BY,
				env: SECRET_ENV_CASES.map((value) => ({
					value,
					result: envResult('SOUSVIDE_AUTH_SECRETS', value),
				})),
				trustProxyEnv: TRUST_ENV_CASES.map((value) => ({
					value,
					result: envResult('SOUSVIDE_TRUST_PROXY', value),
				})),
				dailyBytesEnv: DAILY_BYTES_ENV_CASES.map((value) => ({
					value,
					result: envResult('SOUSVIDE_PROXY_DAILY_BYTES', value),
				})),
				files,
				kids: Object.values(SECRETS).map((secret) => ({
					secret,
					kid: sha256Hex(secret).slice(0, 16),
				})),
				derived,
			},
			null,
			'\t',
		),
	)
}
