# @sousvide/player

The sousvide video player, apart from what the app does around it (history, SponsorBlock, the queue,
account preferences). The workspace package exports its raw `.ts` and `.svelte` files with no build
step; the consuming app compiles them.

| Import                        | Holds                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `@sousvide/player/playback`   | The playback document a server resolves for a video, and its SABR session    |
| `@sousvide/player/backend`    | `PlayerBackend`: everything the engine asks the server, which the app wires  |
| `@sousvide/player/errors`     | `PlayerError` and `playerInvariant`, which every player failure goes through |
| `@sousvide/player/chapters`   | The `Chapter` type and `currentChapterIndex`                                 |
| `@sousvide/player/storyboard` | The `PlayerStoryboard` type: one level of a video's seek preview frames      |
| `@sousvide/player/transcript` | The caption cue and track types                                              |
| `@sousvide/player/ump`        | Readers for UMP varints, the framing of a SABR response                      |

Modules use relative imports and do not depend on the app or its `#/…` aliases. Types the server
needs (`@sousvide/player/playback`, for one) are imported from here by the app's server code too, so
a module both sides import must stay free of browser-only and server-only imports.

Don't add `peerDependencies`, for the reason [@sousvide/ui](../ui/README.md) gives: the app provides
Svelte, which is only a `devDependency` here, for the package's checks.

From the repository root, `bun run check` type-checks, formats and lints the package and
`bun run test` runs its specs, which sit next to the code on `bun:test` and build a DOM with
`happy-dom` where they need one.
