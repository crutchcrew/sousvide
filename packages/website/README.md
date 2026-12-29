# @sousvide/website

The sousvide website and the single source of its documentation. It builds a static site (landing
page and docs for the latest release) published at <https://sousvide.crutchcrew.org>, and exports the
docs content and components that every instance bundles to serve its own version at `/docs`.

- `astro.config.ts`, `src/pages/`, `src/layouts/`, `src/lib/`, `src/scripts/`, `public/`: the static
  site. `src/sections/` holds the landing page's sections.
- `scripts/check-dist.ts`: checks after a build that `dist/` holds every file a deployment needs.
- `src/components/`: the docs chrome and prose styles shared with the app (`./components/*`).

- `content/en/**.md`: pages. `title` and `description` (one sentence) are required frontmatter. The
  title is not repeated as a first-level heading in the body. Link between pages with relative `.md`
  links so the links also work on GitHub; link to repository files with absolute GitHub URLs.
- `marketing/<locale>/*.md`: website pages that are not docs, such as the comparison at `/compare`.
  Instances don't bundle them.
- `content/<locale>/**.md`: translations at the same relative path, with the same headings in the
  same order. Every page is translated into German, French, Spanish, Brazilian Portuguese (`pt`),
  Polish, Russian, Ukrainian, Belarusian, Japanese and Simplified Chinese (`zh`). A missing
  translation falls back to English with a notice. When you change an English page, change its
  translations too; a link's `#anchor` uses the heading id of the page in the link's locale, and the
  tests check every locale's links.
- `src/sidebar.ts`: the ordered page tree. Every page appears exactly once.
- `src/schema.ts`: the frontmatter schema for the content collections.
- `src/i18n/`: the interface and landing page strings, per locale. Every locale translates every
  English key; the tests check that.
- `src/markdown.ts`: the remark and rehype plugins and Shiki options both sites use.
- `src/routes.ts`, `src/site.ts`: page routes and the website URL (`siteUrl`). A translated page is under
  `/<locale>/docs` on the website; an instance serves the interface language at `/docs`.
- `src/content.ts`: reads and validates the pages on disk (Bun only).
- `src/llms.ts`, `src/search.ts`: `llms.txt`, `llms-full.txt`, per-page Markdown and the search index.

Run `bun run dev` from this directory for a dev server. From the repository root, `bun run check`
formats, lints and type-checks the site, `bun run test` runs its unit tests and `bun run build` builds
it and checks that `dist/` holds every file a deployment needs. `SOUSVIDE_VERSION` sets the release
the docs describe.

## Analytics

Set `SOUSVIDE_WEBSITE_CF_BEACON_TOKEN` at build time (CI uses the repository variable
`CF_BEACON_TOKEN`) to enable Cloudflare Web Analytics on the project website—cookieless and
without fingerprinting per Cloudflare; empty or unset disables it, and sousvide instances are
unaffected and send nothing to Cloudflare Web Analytics.
