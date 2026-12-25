# Which library translates the interface

Decision record for [#56](https://github.com/crutchcrew/sousvide/issues/56), December 2026. The code it
describes is on `spike/sv-56-i18n-library`, which is not meant to be merged.

## Decision

- **Library:** Paraglide JS 3.5 with its ICU plugin, reading `messages/{locale}.json`.
- **Islands:** the server resolves their strings and passes them as props. Islands don't import messages.
- **Counts that change in the browser:** the server passes the sentence for zero and one per plural
  category. The island picks one with the browser's `Intl.PluralRules`.
- **Checks:** `inlang check` for the catalog, the existing type checks for calls.

If Paraglide stops being maintained, `intl-messageformat` can read the same ICU files on the server. The
islands wouldn't change, because they only see props. Each `m.key()` call would.

## What an island costs

One Svelte island with six messages, one of them a plural, in a production build of the whole app. Sizes
are the JavaScript the island loads before it hydrates, including Svelte's renderer, each file gzipped on
its own.

| Where the island gets its strings         | 2 languages | 10 languages | Over props, 2 → 10  |
| ----------------------------------------- | ----------: | -----------: | ------------------- |
| Props, resolved on the server             |    26,143 B |     26,143 B | 0                   |
| Paraglide messages imported by the island |    28,391 B |     29,645 B | +2,248 B → +3,502 B |
| ICU text as props, `intl-messageformat`   |    36,039 B |     36,039 B | +9,896 B → +9,896 B |

- Paraglide puts **every language** in the island. Messages the island doesn't use are left out.
- Eight more languages added 1,254 B, about 26 B for each message in each language. At that rate an island
  with 100 messages in 11 languages would carry roughly 29 kB, against the 100 kB budget for a page. That
  is an extrapolation, not a measurement.
- Only Paraglide was measured against ten real languages. The dictionary in both builds holds English and
  Russian; its island can't grow with more, because the page passes it one language's text.
- Props move the text into the HTML, in one language only: the island's tag is 507 B gzipped in Russian,
  against 225 B when the island imports its messages.
- Paraglide's one-build-per-language option doesn't work here. The build stops with "cannot compose with an
  existing builder.buildApp orchestrator", because Astro already has one.

## The language of a request

The middleware wraps the page's render in `paraglideMiddleware`, which keeps the language in
`AsyncLocalStorage`.

- **No leaks under Bun.** 60 overlapping requests, half English and half Russian, each waiting a different
  time mid-page, all came back in one language. So did 400 in a one-off run. Uncompressed, the start
  of the page arrives before that wait, so the language also survives after the middleware has returned.
- **The test can fail.** With `disableAsyncLocalStorage: true` the same test fails.
- **An island must be told its language.** Left alone, Paraglide works it out again in the browser from the
  cookie, then `navigator.languages`. With a language only the server knew, the page arrived in Russian and
  the island switched to English. An account preference (#58) would cause the same. Props avoid it, and so
  does passing `locale` to every message call.
- All three variants hydrated in Russian without a hydration warning and counted 0, 1 and 2 correctly.

## Which checks exist

Each mistake below was made on purpose.

| Mistake                                       | Caught by                            | `.astro`  | `.svelte` |
| --------------------------------------------- | ------------------------------------ | --------- | --------- |
| Translation missing                           | `inlang check`                       | –         | –         |
| Parameter missing or misspelled in a language | `inlang check`                       | –         | –         |
| Plural form missing (Russian few, many)       | `inlang check`                       | –         | –         |
| Call to an unknown message                    | `astro check`, `svelte-check`        | yes       | yes       |
| Call with a misspelled parameter              | `astro check`, `svelte-check`        | yes       | yes       |
| Extra parameter on a message that takes none  | nothing                              | not tried | no        |
| Text passed as a count                        | nothing: parameters accept any value | –         | –         |
| Message never used                            | `inlang check`, with limits          | yes       | yes       |

The unused check gives up if it meets any code it can't follow, and still exits with 0. Over `src/` it found
626 such places, nearly all unrelated to messages. Given only the three files that import messages, it
reported the unused one. #68 should pass it that list and fail when the check reports `incomplete`.

## The fallback

A typed dictionary over the same two files, formatted by `intl-messageformat` 13, on the same page and island.

|                                | Paraglide                                    | Typed dictionary                              |
| ------------------------------ | -------------------------------------------- | --------------------------------------------- |
| Strings resolved on the server | No JavaScript in the island                  | The same                                      |
| Formatting in the island       | +2.2 kB, growing with languages              | +9.9 kB, whatever the number of languages     |
| Unknown or missing key         | Type error; `inlang check`                   | Type error for both                           |
| Parameters                     | Names typed from the catalog                 | Written by hand, never compared with the text |
| Generated code                 | `src/lib/paraglide`, before checks and tests | None                                          |
| Install                        | About 180 MB, development only               | One small package                             |

Paraglide wins on parameters: they are where a hand-written list drifts from the text without anyone noticing.

## Before building on it

- **Pin plugins to installed files.** Paraglide's guides load them from a CDN at `@latest`, which would run
  unreviewed code in every build. `project.inlang/settings.json` points at `node_modules` instead.
- **Ignore `project.inlang/cache`.** The Vite plugin writes it, and in a fresh checkout nothing ignores it, so
  the format check fails in CI while passing locally.
- **Ownership.** The repository moved from `opral` to `generaltranslation`, a translation company. It is MIT
  licensed and had commits this month. Version 3.0 came out in November 2026.
- **#57 needs its own language order.** The spike used Paraglide's cookie, then `Accept-Language`. `?hl=`, the
  account and aliases such as `zh-CN` → `zh-Hans` were not tried.
- **Not tried:** right-to-left languages, client-side navigation between languages, and Safari or Firefox.

## Repeat it

From `packages/app`, after `bun install`:

```sh
bun run perf:i18n        # builds with 10 languages, then 2, and prints the sizes above
bun run i18n:check       # catalog checks; reports the unused check as incomplete
bun run e2e i18n-spike   # builds, then checks isolation and hydration
```

The page is `/spike/i18n?strings=props`, `paraglide`, `dictionary` or `ambient` (Paraglide without a
language passed in). The eight extra languages in `perf/i18n-locales.json` are machine-written and exist
only for the measurement. For the unused check:

```sh
bun run i18n:check --unused-messages --source $(grep -rl lib/paraglide/messages src --include='*.astro' --include='*.svelte')
```

Measured on macOS with Bun 1.4.5, Astro 7.5.2, `@inlang/paraglide-js` 3.5.1, `@inlang/cli` 3.9.1 and
`intl-messageformat` 13.0.0.
