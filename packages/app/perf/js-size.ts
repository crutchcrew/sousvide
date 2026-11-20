import { argv, env, gzipSync, Transpiler } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { Window } from 'happy-dom'

import { withPerfServer } from './server'

const routes = {
	home: '/',
	latest: '/feed/subscriptions?tab=latest',
	history: '/feed/history',
	account: '/account',
	search: '/search?q=computer',
}

const budget = 100_000

async function fetchModule(url: string, cookie: string): Promise<string> {
	const asset = await fetch(url, { headers: { cookie }, signal: AbortSignal.timeout(30_000) })

	if (!asset.ok) {
		throw new Error(`Module ${url}: HTTP ${asset.status}`)
	}

	return asset.text()
}

// oxlint-disable-next-line eslint/max-statements
async function measure(baseURL: string, cookie: string) {
	let failed = false
	const transpiler = new Transpiler({ loader: 'js' })

	for (const [name, path] of Object.entries(routes)) {
		const pageURL = new URL(path, baseURL)

		// oxlint-disable-next-line eslint/no-await-in-loop
		const response = await fetch(pageURL, {
			headers: { cookie },
			redirect: 'manual',
			signal: AbortSignal.timeout(60_000),
		})

		if (!response.ok) {
			throw new Error(`${path}: HTTP ${response.status}; expected the requested page`)
		}

		const window = new Window({
			url: pageURL.href,
			settings: {
				// oxlint-disable-next-line typescript/no-deprecated -- Keep scripts from running until happy-dom removes the option.
				disableJavaScriptEvaluation: true,
				disableJavaScriptFileLoading: true,
				// oxlint-disable-next-line typescript/no-deprecated -- Skip stylesheets until happy-dom removes the option.
				disableCSSFileLoading: true,
			},
		})

		const modules = new Set<string>()
		let bytes = 0

		// oxlint-disable-next-line eslint/func-style
		const enqueue = (specifier: string, parent: URL) => {
			// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
			if (/^(https?:|\/|\.)/.test(specifier)) {
				modules.add(new URL(specifier, parent).href)
			}
		}

		// oxlint-disable-next-line eslint/func-style
		const imports = (source: string, parent: URL) => {
			for (const entry of transpiler.scanImports(source)) {
				if (entry.kind === 'import-statement') {
					enqueue(entry.path, parent)
				}
			}
		}

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop
			window.document.write(await response.text())

			for (const script of window.document.querySelectorAll('script[type="module"]')) {
				const src = script.getAttribute('src')

				if (src !== null && src !== '') {
					enqueue(src, pageURL)
				} else {
					bytes += gzipSync(script.textContent).length
					imports(script.textContent, pageURL)
				}
			}

			for (const link of window.document.querySelectorAll('link[rel~="modulepreload"][href]')) {
				// oxlint-disable-next-line typescript/no-non-null-assertion
				enqueue(link.getAttribute('href')!, pageURL)
			}

			// Astro loads hydrated components via dynamic imports rather than module script tags.
			for (const island of window.document.querySelectorAll('astro-island[client]')) {
				for (const attribute of ['component-url', 'renderer-url']) {
					const url = island.getAttribute(attribute)

					// oxlint-disable-next-line eslint/max-depth, typescript/strict-boolean-expressions
					if (url) {
						enqueue(url, pageURL)
					}
				}
			}
		} finally {
			// oxlint-disable-next-line eslint/no-await-in-loop
			await window.happyDOM.close()
		}

		// Fetch in waves: each wave runs in parallel, and the imports it reveals make the next one.
		let wave = [...modules]

		while (wave.length > 0) {
			const seen = new Set(modules)
			// oxlint-disable-next-line eslint/no-await-in-loop, typescript/promise-function-async -- a wave needs the imports found by the one before
			const sources = await Promise.all(wave.map((url) => fetchModule(url, cookie)))

			for (const [index, source] of sources.entries()) {
				bytes += gzipSync(source).length
				imports(source, new URL(wave[index]))
			}

			wave = [...modules].filter((url) => !seen.has(url))
		}

		const status = bytes > budget ? 'FAIL' : 'PASS'
		invariant.log(
			`${name}: ${(bytes / 1000).toFixed(2)} kB gzip; budget=100 kB; ${status}; modules=${modules.size} (including static imports and hydrated islands)`,
		)

		if (status === 'FAIL') {
			failed = true
		}
	}

	if (failed) {
		// oxlint-disable-next-line eslint/no-undef
		process.exitCode = 1
	}
}

// An existing server can be supplied; authenticated pages require PERF_COOKIE in that mode.
await (argv[2] ? measure(argv[2], env.PERF_COOKIE ?? '') : withPerfServer(measure))
