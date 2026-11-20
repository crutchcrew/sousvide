import { file, stdout, write } from 'bun'

/*
 * Asserts the files a deployment needs exist in dist/ after `bun run build`, and that the machine
 * endpoints and the search index are not empty. Runs as the second step of the `build` task.
 */
const dist = new URL('../dist/', import.meta.url).pathname

const REQUIRED = [
	'index.html',
	'de/index.html',
	'404.html',
	'docs/index.html',
	'docs/index.md',
	'docs/install/docker/index.html',
	'docs/install/docker.md',
	'de/docs/install/docker/index.html',
	'de/docs/install/docker.md',
	'docs/search.json',
	'de/docs/search.json',
	'llms.txt',
	'llms-full.txt',
	'robots.txt',
	'sitemap-index.xml',
	'social-preview.png',
	'favicon.svg',
]

const missing: string[] = []

for (const path of REQUIRED) {
	// oxlint-disable-next-line eslint/no-await-in-loop -- A few dozen stat calls, reported in order.
	if (!(await file(`${dist}${path}`).exists())) {
		missing.push(path)
	}
}

if (missing.length > 0) {
	throw new Error(`dist/ is missing: ${missing.join(', ')}`)
}

const index: unknown = await file(`${dist}docs/search.json`).json()

const llms = await file(`${dist}llms.txt`).text()

if (!Array.isArray(index) || index.length === 0 || !llms.includes('/docs/install/docker.md')) {
	throw new Error('dist/ has an empty search index or an llms.txt without the docs')
}

await write(
	stdout,
	`dist/ ok: ${REQUIRED.length} files, ${index.length} pages in the search index\n`,
)
