import { unified } from '@astrojs/markdown-remark'
import sitemap from '@astrojs/sitemap'
import svelte from '@astrojs/svelte'
import { tailwindReference } from '@sousvide/ui/tailwind-reference'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

import { rehypeCodeBlocks, rehypeTables } from './src/code-blocks'
import { DEFAULT_LOCALE, LOCALES } from './src/i18n/locales'
import {
	codeHighlighting,
	rehypeExternalLinks,
	rehypeHeadingAnchors,
	remarkCallouts,
	remarkRewriteLinks,
} from './src/markdown'
import { siteUrl } from './src/site'

export default defineConfig({
	output: 'static',
	site: siteUrl,
	trailingSlash: 'ignore',
	build: { format: 'directory' },
	i18n: {
		defaultLocale: DEFAULT_LOCALE,
		locales: [...LOCALES],
		routing: { prefixDefaultLocale: false },
	},
	markdown: {
		// Astro 7 renders Markdown with Satteri by default, which runs no remark or rehype plugins.
		processor: unified({
			remarkPlugins: [remarkRewriteLinks, remarkCallouts],
			rehypePlugins: [rehypeExternalLinks, rehypeHeadingAnchors, rehypeCodeBlocks, rehypeTables],
		}),
		shikiConfig: codeHighlighting.shikiConfig,
	},
	integrations: [svelte(), sitemap()],
	vite: {
		plugins: [tailwindReference(`${import.meta.dirname}/src/main.css`), tailwindcss()],
		build: { assetsInlineLimit: 0 },
	},
	server: { port: 7677 },
})
