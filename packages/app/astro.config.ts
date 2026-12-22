import { env } from 'bun'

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
			remarkPlugins: [remarkRewriteLinks, remarkCallouts],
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
	integrations: [svelte()],
	image: {
		remotePatterns: [{ protocol: 'https', hostname: 'i.ytimg.com' }],
		// Same route as Astro's, with an on-disk transform cache in front of it.
		endpoint: { route: '/_image', entrypoint: './src/server/image-endpoint.ts' },
	},
	vite: {
		plugins: [
			// The bundle measurement (perf/i18n-size.ts) builds against a catalog with more languages
			paraglideVitePlugin({ project: env.I18N_SPIKE_PROJECT ?? './project.inlang' }),
			tailwindReference(`${import.meta.dirname}/src/main.css`),
			tailwindcss(),
		],
		// The Svelte dependency crawl otherwise externalizes these source packages.
		ssr: { noExternal: ['astro', '@sousvide/player', '@sousvide/ui', '@lucide/svelte'] },
		// Ship hoisted scripts as files, never inline: ClientRouter appends a `data:` sentinel script
		// after inline module scripts, which the script CSP (no `data:`) blocks on every navigation.
		build: {
			assetsInlineLimit: 0,
			// Shaka (@crutchcrew/shaka) is one pre-pruned chunk, loaded only by watch; page budgets live in perf/js-size.ts.
			chunkSizeWarningLimit: 1050,
			rolldownOptions: {
				output: {
					codeSplitting: {
						groups: [
							{
								name: 'shaka',
								test: /@crutchcrew[\\/]shaka[\\/]index\.js$/u,
							},
						],
					},
				},
			},
		},
	},
})
