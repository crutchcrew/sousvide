# Shaka Player build

Builds [`@crutchcrew/shaka`](https://www.npmjs.com/package/@crutchcrew/shaka), the UI-less Shaka
Player (DASH, HLS, SABR) the app plays video with, from the upstream `shaka-player` npm source with
Rolldown. The app installs it from npm like any other dependency. This README is for working on the
build; [`npm-readme.md`](npm-readme.md) is the package's own README on npm, which the build copies
into `dist/`.

```sh
bun packages/shaka/scripts/build.ts 5.3.8     # fetch, patch and bundle into dist/
bun packages/shaka/scripts/smoke.ts           # check the bundle's shape, behaviour and gzip size
bun packages/shaka/scripts/deps.ts [version]  # report what lib/variant.ts keeps of the latest (or given) version
bun packages/shaka/scripts/check.ts [version] # print whether that version (default: upstream latest) is unpublished
```

The publish version is the upstream version, or `<upstream>-r<N>` for a rebuild of the same source.
Adding, changing or removing a patch, a stub or anything in `scripts/` changes the build, so bump
`-r<N>`. `bun run test` at the root builds and smoke-tests the version pinned in `vite.config.ts`.

The Shaka workflow (`.github/workflows/shaka.yml`) builds, smoke-tests and publishes a new version
to npm, then opens a pull request that moves the app to it. To publish by hand, from `dist/`:

```sh
npm publish --access public
```

## GitHub Packages mirror

The workflow also publishes each version to GitHub's npm registry
([`npm.pkg.github.com`](https://github.com/crutchcrew/sousvide/pkgs/npm/shaka)), linked to this
repository. It republishes the npmjs tarball byte for byte, so both registries serve the same
integrity. Provenance stays on npmjs, because GitHub's registry doesn't support it. The mirror step
runs on every workflow run and publishes only what GitHub lacks. To backfill a version npm already
has, dispatch the workflow for it:

```sh
gh workflow run shaka.yml -f version=5.3.8
```

GitHub's registry requires a token even for public packages. That's why the app installs from
npmjs. To install from the mirror, point the scope at it with a token that can read packages (a
classic personal access token with `read:packages`, or `GITHUB_TOKEN` in Actions):

```ini
# .npmrc
@crutchcrew:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```toml
# bunfig.toml
[install.scopes]
"@crutchcrew" = { url = "https://npm.pkg.github.com", token = "$GITHUB_TOKEN" }
```

This sends every `@crutchcrew` package to GitHub, and only `@crutchcrew/shaka` is mirrored there. A
project that also depends on another one, such as `@crutchcrew/invariant`, has to keep installing
from npmjs.

## Patches

`patches/*.patch` are applied in order on every build; one that no longer applies fails the build.
Each header says how to tell upstream fixed the bug. To write one, from a scratch directory holding
`a/` and `b/` copies of the upstream file:

```sh
git diff --no-index --src-prefix= --dst-prefix= \
  a/lib/media/segment_prefetch.js b/lib/media/segment_prefetch.js > 0001-short-name.patch
```

## What the build leaves out

`scripts/lib/variant.ts` decides, each entry with the reason it's safe for the app:

- `EXCLUDE`: entry namespaces left out. A namespace a kept file `goog.require`s still ships, and the
  build fails if kept code names a namespace that isn't bundled.
- `STUBS`: upstream files swapped for `stubs/<file>`, for code Player or MediaSourceEngine requires
  but the app never reaches (CMCD, UITextDisplayer, SpeechToText, ClearKey decryption, LCEVC). A stub
  either behaves like the idle original or throws if built. The build fails when a stub no longer
  provides what upstream's file did, misses a member kept code uses, or (unless it throws) misses a
  public method of the class.
- `RESERVED_PRIVATES`: Shaka's private `foo_` members are mangled like Closure would; names the app
  reads by name stay. Add any private the app starts to touch.

## Closure-like minification

Rolldown can't do what Closure ADVANCED does with Shaka's annotations, so the goog plugin does part
of it: calls to silenced `shaka.log` levels are dropped, `@enum` values are inlined
(`scripts/lib/enums.ts`), and namespaces are read through module bindings instead of `shaka.a.B` chains
(`scripts/lib/collapse.ts`). The last two rely on upstream's strict deps: every runtime use of another
file's namespace is a `goog.require`.

`smoke.ts` covers these with DASH and HLS manifests parsed from memory (`smoke-manifests.ts`) and a
synthetic TS segment transmuxed on the main thread and in `transmuxer-worker.js`
(`smoke-transmux.ts`).
