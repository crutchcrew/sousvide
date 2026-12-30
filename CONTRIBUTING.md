# Contributing to sousvide

Thanks for helping. This guide covers the repository layout, setup, the checks a change has to pass
and how review works. For questions, use [GitHub Discussions](https://github.com/crutchcrew/sousvide/discussions);
for a bug or a feature, start with an [issue](https://github.com/crutchcrew/sousvide/issues/new/choose)
so the change can be agreed on before you write it. To open a pull request you have to be
[vouched](#vouching) for first.

## The repository

A Bun workspace, one lockfile (`bun.lock`) at the root:

| Package            | What it is                                                                          |
| ------------------ | ----------------------------------------------------------------------------------- |
| `packages/app`     | The sousvide server: Astro on the Node adapter, run with Bun, one SQLite database   |
| `packages/ui`      | Shared Astro and Svelte components and the theme, with an Astrobook story site      |
| `packages/player`  | The video player, apart from what the app does around it                            |
| `packages/website` | The website and the documentation every instance serves at `/docs`                  |
| `packages/aislist` | The list of AI-generated channels kept out of recommendations: loader and Worker    |
| `packages/shaka`   | Builds and publishes `@crutchcrew/shaka`, the Shaka Player build the app plays with |
| `skills/`          | Agent Skills for operating an instance                                              |

Each package has a README with its own commands.

## Setup

Use the Bun version in the root [package.json](package.json) (`packageManager`). Everything runs on
Bun; you don't need Node.

```sh
bun install
cd packages/app
cp .env.example .env    # optional: local settings
bun run dev             # http://localhost:7676
```

`bun run dev` in `packages/ui` starts the Astrobook story site on <http://localhost:6006>, and in
`packages/website` the website. The
[environment variables reference](packages/website/content/en/reference/environment-variables.md)
lists every setting.

## Checks

The repository uses Vite+ (`vp`) for formatting (oxfmt), linting (oxlint,
type-aware through tsrs) and cached tasks. Run these from the root before you open a pull request:

```sh
bun run check   # type checks (astro check, svelte-check), then format, lint and the type-aware rules
bun run test    # every package's unit tests
bun run build   # app, website and Shaka builds
bun run fix     # formats and applies safe lint fixes; review the diff before committing
```

For a change to the app, also run its end-to-end suite, which builds first and needs Playwright's
Chromium (`bun --bun playwright install chromium` once):

```sh
cd packages/app
bun run e2e
```

A change to HLS playback also has specs for WebKit, Chromium and Firefox, on synthetic streams. They
need a Mac and Playwright's WebKit and Firefox (`bun --bun playwright install webkit firefox` once),
no build, and don't run in CI:

```sh
cd packages/app
bun run e2e:hls
```

A change to the database schema needs a migration from `bun run db:generate --name <change>` in
`packages/app`. Migrations that shipped in a release never change. A dependency change regenerates
`THIRD_PARTY_NOTICES.md` with `bun run notices` in `packages/app`.

Lint and format rules come from the `@configg/bases` presets, configured in the root
[vite.config.ts](vite.config.ts). Every diagnostic fails the check. Fix the code rather than
silencing a rule; where a rule is genuinely wrong for a line, disable it for that line only, with a
reason: `// oxlint-disable-next-line <rule> -- <why>`. A suppression that no longer matches anything
fails the check too.

For a user-facing change, try the affected flow in a browser and say what you checked.

## Conventions

- **Runtime:** TypeScript on Bun. Import Bun's APIs from `'bun'` rather than the `Bun` global, and
  prefer them to Node's.
- **Layers:** the app's folders have import rules (`packages/app/boundaries.ts`): features don't
  reach into each other, shared code doesn't import runtime built-ins, and so on. Lint enforces them.
- **Components:** Astro for anything that renders on the server, Svelte for interaction. Shared parts
  live in `packages/ui`; its [README](packages/ui/README.md) describes the folder layout and stories.
- **Styling:** semantic theme tokens from `packages/ui/src/theme.css`, never raw colors. Component
  variants are data attributes styled in the component's own CSS.
- **Tests:** next to the code they test (`*.spec.ts`), on `bun:test`, with one top-level `describe`
  per file. Use the Fishery factories in `packages/app/tests/factories` and one test database per file.
- **Comments** explain why, not what, and start with a capital letter.

### Messages

Interface text lives in `packages/app/messages`, one file per language. English (`en.json`) is the source.

- **Keys** are `snake_case` and name the place, then the text's role: `not_found_title`, `theme_dark`.
  Never put the English wording in a key.
- **Whole sentences.** A message is a complete sentence or label with named parameters
  (`{name}`), in ICU MessageFormat. Never join messages or add an "s" to one: other languages order
  words differently.
- **Plurals** are ICU plurals whose every form is a whole sentence:
  `{count, plural, one {{number} video saved} other {{number} videos saved}}`. A translation has every form its
  language needs. `count` picks the form and `number` is what the reader sees; `exactCount(1234)` ("1,234") and
  `compactCount(1234)` ("1.2K") in `#/server/i18n/format` give both.
- **Numbers, dates and ages** come from `#/server/i18n/format`, which knows the request's language and the
  viewer's time zone. The browser reports its zone in the `sousvide:timezone` cookie; until then it is UTC. Never
  call `toLocaleDateString()` or an `Intl` formatter with a fixed or missing language.
- **On the server**, call the message:
  `import * as m from '#/server/i18n/paraglide/messages'`, then `m.not_found_title()`. It renders in the
  language of the request, which `getLocale()` in `#/server/i18n/paraglide/runtime` returns.
- **Islands get strings as props** from the `.astro` file that renders them, and never import messages: that
  would ship every language to the browser, and lint refuses it. Format numbers and dates on the server too, so
  that hydration can't change them. For a count that changes in the browser, pass
  `pluralMessage(m.videos_count)` and write it with `exactText` from `#/lib/plural`, which has the language.
- **Server islands and `/partials/`** are separate requests, without the page's `?hl=`. They follow the
  account, the cookie and the browser.
- **A new language** is a file named by its BCP 47 tag, listed in `project.inlang/settings.json`. Chinese is
  `zh-Hans` and `zh-Hant`; region tags such as `zh-CN` lead there. Nobody sees the language until it's also
  in the allow-list, `src/server/i18n/offered-locales.ts`. A message it lacks falls back to the shorter tag
  (`pt-BR` → `pt`), then English.
- **Test-only languages:** every compile generates `en-XA` (accented and longer) and `en-XB` (mirrored, right
  to left) from `en.json`. They are never offered to readers, and `bun run dev` refreshes them
  only when it starts. `tests/e2e/pseudo-locale.spec.ts` opens pages in
  `en-XA`, on every pull request, and fails on text that isn't from the catalog and on sideways overflow. When
  you move a page's text to the catalog, add the page to the spec's list, or delete the part you
  translated from its `untranslated` list.
- **Text from YouTube or a user**, such as a video title, isn't translated: put `data-upstream` on its element, so
  that spec skips it. Inside a message, pass it as a parameter.

`bun run check` fails on a call to an unknown message, a missing or misspelled parameter, a translation
of a message English doesn't have, invalid ICU syntax, a translation with other parameters or missing plural
forms, and an English message that nothing calls as `m.key`. The
messages are compiled into `src/server/i18n/paraglide`, which git ignores: `dev`, `build`, `check` and
`test` do it, and `bun run i18n:compile` in `packages/app` does it alone, for `bun test` or an editor.

## Vouching

Pull requests are open to people a maintainer has vouched for, using
[Vouch](https://github.com/mitchellh/vouch). The list is [.github/VOUCHED.td](.github/VOUCHED.td).
A pull request from someone who isn't on it fails the "Pull request author" check, and a maintainer
closes it. On an outside contributor's pull request from a fork, that check and Checks wait until a
maintainer approves the workflows to run.
Maintainers and collaborators with write access don't need an entry. Issues and discussions are open to
everyone.

To get vouched, open an issue for the change you'd like to make, or a discussion, and say a little
about yourself and what you plan. Once a maintainer agrees, they comment `vouch` on it. That opens a
pull request adding you to the list, and when it merges you can open yours. If you opened yours
first, ask a maintainer to re-run its "Pull request author" check.

Maintainers manage the list with a comment whose first line is one of these, on an issue, pull
request or discussion:

| Comment                     | Effect                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `vouch [@user] [reason]`    | Vouches for the author, or for `@user`                                                |
| `denounce [@user] [reason]` | Blocks the author, or `@user`: their issues close, their pull requests fail the check |
| `unvouch [@user]`           | Removes the author, or `@user`, from the list                                         |

Each one opens a pull request against `.github/VOUCHED.td` that a maintainer approves and merges
like any other; the change takes effect once it is on `main`. GitHub Actions opens that pull
request, so GitHub holds its Checks and "Pull request author" runs: someone with write access selects
**Approve workflows to run** on it first, which is separate from approving the pull request. Comments
from anyone below the triage role are ignored.

## Pull requests

Keep a pull request focused on one change, and fill in the template: what changed and why, the
linked issue, and the checks you ran. Every pull request runs the Checks workflow (type checks,
format, lint, unit tests, build, migration and notices checks). A pull request merges into `main` once
those checks pass, a maintainer has approved it and every review thread is resolved; pushing new
commits dismisses an earlier approval. Maintainers review for performance, simplicity, modularity
and readability, in that order. Answer each review comment, fix valid findings and explain any
suggestion you decline.

## Releases

Every merge to `main` that passes Checks publishes a nightly. A maintainer cuts a release:

1. Run the **Release pull request** workflow from the Actions tab (or
   `gh workflow run release-pr.yml -f bump=patch`, `minor` or `major`). It opens a
   `release/v<version>` pull request that bumps `packages/app` and drafts
   [`packages/app/changelog/<version>.md`](packages/app/changelog/README.md) from the pull requests
   merged since the last release.
2. Rewrite the draft for the people who run sousvide and delete its `TODO(release)` comment.
   Checks fail until it's gone.
3. Merge. CI tags the branch's last commit `v<version>`, publishes the image (`<version>`,
   `<major>.<minor>` and `latest`) and creates the GitHub release with the file as its notes.

## Licensing of contributions

Contributions are accepted under the project's [license](LICENSE), AGPL-3.0-only. There is no
contributor license agreement (CLA) and no sign-off requirement.
