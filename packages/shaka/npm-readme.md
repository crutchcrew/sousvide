# @crutchcrew/shaka

A UI-less build of [Shaka Player](https://github.com/shaka-project/shaka-player) 5 for DASH, HLS and
YouTube's SABR streams. It's an ES module bundled with [Rolldown](https://rolldown.rs) straight from
upstream's source, and it's about a quarter smaller than upstream's compiled build.

It's built for [sousvide](https://github.com/crutchcrew/sousvide), a self-hosted YouTube front-end,
which plays every video with it. sousvide decides what the build keeps, so a release follows that
app's needs. You're welcome to use it elsewhere, but compare the omissions below with what your
player needs first.

## Install

```sh
npm install @crutchcrew/shaka
```

## Use

```ts
import shaka from '@crutchcrew/shaka'

shaka.polyfill.installAll()

const player = new shaka.Player()
await player.attach(document.querySelector('video'))
await player.load('https://example.com/manifest.mpd')
```

The API, types and configuration are upstream's: see the
[Shaka Player documentation](https://shaka-player-demo.appspot.com/docs/api/index.html). The default
export is the `shaka` namespace, and `index.d.ts` carries upstream's types.

MPEG-TS segments are transmuxed in a worker that ships as its own file. With a bundler that turns a
file into a URL (Vite's `?url`, for example), pass it to Shaka:

```ts
import transmuxWorkerUrl from '@crutchcrew/shaka/transmuxer-worker?url'

player.configure({ mediaSource: { transmuxWorkerUrl } })
```

## Differences from upstream

- **No UI, offline storage, Cast, ads, queue or MoQ** (`shaka.ui`, `shaka.offline`, `shaka.cast`,
  `shaka.ads`, `shaka.queue`, `shaka.msf`), and no Matroska support, which upstream's compiled build
  leaves out too.
- **Fewer text parsers:** no SRT, SSA, TTML or WebVTT-in-MP4. WebVTT and CEA captions remain.
- **Fewer transmuxers:** MPEG-TS with AVC/HEVC and AAC/AC-3 remains; raw AC-3, E-AC-3 and MP3
  segments don't.
- **Modern browsers only:** polyfills for engines that can't run Shaka 5 anyway are gone, and so is
  the XHR networking plugin; fetch is used everywhere.
- **Stubs** stand in for parts the player requires but sousvide never reaches: CMCD, the UI text
  displayer, speech-to-text, ClearKey decryption and LCEVC. Each behaves like its idle original or
  throws if used.
- **Private members are mangled**, as Closure's advanced mode does upstream; only the public API is
  stable.
- **Patches** fix upstream bugs sousvide hit before upstream did. Each is listed, with how to tell
  when upstream has fixed it, in the [build's README](https://github.com/crutchcrew/sousvide/tree/main/packages/shaka#patches).

## Versions

A version is the upstream Shaka version it's built from, such as `5.3.6`. `5.3.6-r1` is a rebuild
of the same upstream source, after a change to the build, its patches or its stubs.

## Source and license

The build lives in [`packages/shaka`](https://github.com/crutchcrew/sousvide/tree/main/packages/shaka)
of the sousvide repository, and every release is built and published from there by CI, with npm
provenance. Report problems with this build in
[sousvide's issues](https://github.com/crutchcrew/sousvide/issues); problems that also happen with
upstream's own build belong [upstream](https://github.com/shaka-project/shaka-player/issues).

Shaka Player is © Google LLC and licensed under the [Apache License 2.0](./LICENSE), which this
package keeps.
