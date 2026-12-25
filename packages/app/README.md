# @sousvide/app

The sousvide server: an Astro app on the Node adapter, run with Bun, storing everything in one SQLite
database. It compiles the sources of [@sousvide/ui](../ui/README.md) and
[@sousvide/player](../player/README.md), the documentation and Markdown pipeline of
[@sousvide/website](../website/README.md) and the channel list of
[@sousvide/aislist](../aislist/README.md) into its build.

Copy `.env.example` to `.env` for local settings. It covers the common ones; the
[environment variables reference](../website/content/en/reference/environment-variables.md) lists
every variable and its default.
From `packages/app/`:

| Command                               | Does                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `bun run dev`                         | Starts the dev server on <http://localhost:7676>                                         |
| `bun run start`                       | Serves the production build from `dist/`                                                 |
| `bun run admin -- <command>`          | Manages invites, admins and passwords against `SOUSVIDE_DATABASE_PATH`                   |
| `bun run db:generate --name <change>` | Generates a migration from `src/server/db/schema/`                                       |
| `bun run e2e`                         | Builds, then runs the Playwright suite (`bun run e2e:nightly` for live YouTube playback) |
| `bun run perf:js`, `perf:load`        | Checks the page JavaScript budgets in `perf/budgets.json` and measures load              |
| `bun run i18n:compile`, `i18n:check`  | Compiles `messages/` for the type check and tests, and checks the translations           |
| `bun run notices`                     | Regenerates `THIRD_PARTY_NOTICES.md` at the repository root                              |

From the repository root, `bun run check` formats, lints and type-checks the app (`astro check`
covers the `.astro` and `.svelte` files), `bun run test` runs its unit tests and `bun run build`
builds it with the other packages. `vp run @sousvide/app#check-migrations` fails when a migration that
shipped in the latest release tag changed.

Layers and what each may import are enforced by the lint rules in `boundaries.ts`.
