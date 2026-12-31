import { unified } from '@astrojs/markdown-remark'
import node from '@astrojs/node'
import svelte from '@astrojs/svelte'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { tailwindReference } from '@sousvide/ui/tailwind-reference'
import { rehypeCodeBlocks, rehypeTables } from '@sousvide/website/code-blocks'
import {
	codeHighlighting,
	rehypeExternalLinks,
	rehypeHeadingAnchors,
	remarkCallouts,
	remarkRewriteLinks,
} from '@sousvide/website/markdown'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

import { layoutChunkGroups, skipEmptyChunks } from './src/server/layout-chunk'
import { precompressAssets } from './src/server/precompress'

export default defineConfig({
	output: 'server',
	adapter: node({ mode: 'standalone' }),
	server: { port: 7676 },
	/*
	 * Only the bundled documentation is Markdown. The pipeline is the website's, with class-based Shiki
	 * output: the CSP forbids the inline styles the default themes would emit, so the warning Astro prints
	 * for Shiki under a CSP doesn't apply here.
	 */
	markdown: {
		processor: unified({
			remarkPlugins: [[remarkRewriteLinks, { linkLocale: 'en' }], remarkCallouts],
			rehypePlugins: [rehypeExternalLinks, rehypeHeadingAnchors, rehypeCodeBlocks, rehypeTables],
		}),
		shikiConfig: codeHighlighting.shikiConfig,
	},
	security: {
		// Middleware checks all non-prerendered routes except /metrics before session/DB work, using SOUSVIDE_PUBLIC_ORIGIN behind proxies.
		checkOrigin: false,
		csp: {
			directives: [
				"default-src 'self'",
				// The blob: scheme shows a picture chosen in the browser (welcome step 2) before it is saved; it names no other site.
				"img-src 'self' data: blob:",
				"media-src 'self' blob: data:",
				"connect-src 'self'",
				"font-src 'self' data:",
				"frame-src 'self'",
				"frame-ancestors 'self'",
				"object-src 'none'",
				"base-uri 'self'",
				"form-action 'self'",
			],
			scriptDirective: { resources: ["'self'"] },
			// Astro omits style hashes with unsafe-inline, preserving style attributes and Svelte styles.
			styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
		},
	},
	integrations: [svelte(), precompressAssets()],
	image: {
		remotePatterns: [{ protocol: 'https', hostname: 'i.ytimg.com' }],
		// Same route as Astro's, with an on-disk transform cache in front of it.
		endpoint: { route: '/_image', entrypoint: './src/server/image-endpoint.ts' },
	},
	vite: {
		plugins: [
			paraglideVitePlugin({ project: './project.inlang' }),
			tailwindReference(`${import.meta.dirname}/src/main.css`),
			tailwindcss(),
			skipEmptyChunks(),
		],
		/*
		 * The Svelte dependency crawl otherwise externalizes these source packages. youtubei.js is hundreds of
		 * small files, which take the first request half a second to load unless they are in the bundle.
		 */
		ssr: {
			noExternal: ['astro', '@sousvide/player', '@sousvide/ui', '@lucide/svelte', 'youtubei.js'],
		},
		// Ship hoisted scripts as files, never inline: ClientRouter appends a `data:` sentinel script
		// after inline module scripts, which the script CSP (no `data:`) blocks on every navigation.
		// Small component styles go into the page: each would hold up the first paint for a request of its own.
		build: {
			assetsInlineLimit: (path, content) => path.endsWith('.css') && content.length < 4096,
			// Shaka (@crutchcrew/shaka) is one pre-pruned chunk, loaded only by watch; page budgets live in perf/js-size.ts.
			chunkSizeWarningLimit: 1050,
		},
		environments: {
			client: {
				build: {
					rolldownOptions: {
						output: {
							codeSplitting: {
								groups: [
									{
										name: 'shaka',
										test: /@crutchcrew[\\/]shaka[\\/]index\.js$/u,
										priority: 1,
									},
									...layoutChunkGroups(),
								],
							},
						},
					},
				},
			},
		},
	},
})
