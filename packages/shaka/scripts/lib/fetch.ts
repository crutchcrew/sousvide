import { $, file, spawn } from 'bun'
import assert from 'node:assert'
import { join } from 'node:path'
import { pid } from 'node:process'

import * as v from 'valibot'

const CACHE = join(import.meta.dir, '..', '..', '.cache')

const DistTags = v.object({ latest: v.optional(v.string()) })

const Packument = v.object({ 'dist-tags': v.optional(DistTags) })

export async function latestUpstream(): Promise<string> {
	const url = 'https://registry.npmjs.org/shaka-player'

	const res = await fetch(url, {
		headers: { accept: 'application/vnd.npm.install-v1+json' },
	})

	assert.ok(res.ok, `GET ${url}: ${res.status}`)
	const latest = v.parse(Packument, await res.json())['dist-tags']?.latest
	assert.ok(latest !== undefined && latest !== '', `${url}: no dist-tags.latest`)

	return latest
}

export async function fetchShaka(version: string): Promise<string> {
	if (!/^\d+\.\d+\.\d+$/u.test(version)) {
		throw new Error(`bad shaka-player version: ${version}`)
	}

	const root = join(CACHE, version)

	if (await file(join(root, 'shaka-player.uncompiled.js')).exists()) {
		return root
	}

	const url = `https://registry.npmjs.org/shaka-player/-/shaka-player-${version}.tgz`
	const res = await fetch(url)
	assert.ok(res.ok, `GET ${url}: ${res.status}`)
	const tmp = `${root}.tmp-${pid}`
	await $`rm -rf ${tmp}`
	await $`mkdir -p ${tmp}`

	const tar = spawn(['tar', '-xz', '-C', tmp, '--strip-components=1'], {
		stdin: new Uint8Array(await res.arrayBuffer()),
		stdout: 'inherit',
		stderr: 'inherit',
	})

	if ((await tar.exited) !== 0) {
		await $`rm -rf ${tmp}`
		throw new Error('tar failed')
	}

	await $`rm -rf ${root}`
	await $`mv ${tmp} ${root}`

	return root
}

/** `5.3.6-r1` is a rebuild of upstream `5.3.6`; `5.3.6-t1` was a test publish of it. */
export function upstreamVersion(version: string): string {
	return version.replace(/-[rt]\d+$/u, '')
}
