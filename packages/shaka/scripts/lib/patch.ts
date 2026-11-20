import { $, env, Glob, spawnSync } from 'bun'
import assert from 'node:assert'
import { basename, dirname, join } from 'node:path'

const PACKAGE = join(import.meta.dir, '..', '..')

export async function patchFiles(): Promise<string[]> {
	const names = await Array.fromAsync(new Glob('patches/*.patch').scan({ cwd: PACKAGE }))

	return names.toSorted().map((name) => join(PACKAGE, name))
}

export async function patchShaka(root: string): Promise<string> {
	const out = `${root}-patched`
	await $`rm -rf ${out}`
	await $`mkdir -p ${out}`

	for await (const entry of new Glob('*').scan({ cwd: root, onlyFiles: false, dot: true })) {
		if (entry !== 'dist') {
			await $`cp -R ${join(root, entry)} ${out}/`
		}
	}

	for (const patch of await patchFiles()) {
		/* Keep git from finding this repository above `.cache/`: outside a repository, `git apply`
		 * patches the files in `cwd` and rejects any hunk whose context doesn't match. */
		const apply = spawnSync(['git', 'apply', '--verbose', patch], {
			cwd: out,
			env: { ...env, GIT_CEILING_DIRECTORIES: dirname(out) },
			stdout: 'inherit',
			stderr: 'inherit',
		})

		assert.ok(
			apply.exitCode === 0,
			`patches/${basename(patch)} does not apply to ${basename(root)}`,
		)
	}

	return out
}
