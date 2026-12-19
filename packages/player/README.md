# @sousvide/player

The sousvide video player, apart from what the app does around it (history, SponsorBlock, the queue,
account preferences). The workspace package exports its raw `.ts` and `.svelte` files with no build
step; the consuming app compiles them.

| Import                                     | Holds                                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `@sousvide/player`                         | `Player` and its `Player.*` parts; `getPlayerContext` for parts the page adds                      |
| `@sousvide/player/playback`                | The playback document a server resolves for a video, and its SABR session                          |
| `@sousvide/player/backend`                 | `PlayerBackend`: everything the engine asks the server, which the app wires                        |
| `@sousvide/player/engine`                  | `Player`, the playback engine on Shaka; the app imports it lazily                                  |
| `@sousvide/player/engine/storage`          | What the device remembers between videos: volume, protocol, bandwidth, decode limits, ambient glow |
| `@sousvide/player/engine/quality`          | Quality levels and the viewer's pick                                                               |
| `@sousvide/player/engine/captions`         | Caption lines, placement and track choice, drawn by the page                                       |
| `@sousvide/player/engine/native-captions`  | Captions as a text track, for when the browser shows the video outside the page                    |
| `@sousvide/player/engine/airplay`          | Whether the video is playing to an AirPlay target                                                  |
| `@sousvide/player/engine/diagnostics`      | `PlaybackDiagnostics`: the events a load records, and the listener that takes them                 |
| `@sousvide/player/engine/sabr-diagnostics` | `SabrDiagnostics`: the SABR request summaries added to those events                                |
| `@sousvide/player/diagnostics`             | The diagnostic event schema, which the server checks uploads against                               |
| `@sousvide/player/errors`                  | `PlayerError` and `playerInvariant`, which every player failure goes through                       |
| `@sousvide/player/chapters`                | The `Chapter` type and `currentChapterIndex`                                                       |
| `@sousvide/player/storyboard`              | The `PlayerStoryboard` type: one level of a video's seek preview frames                            |
| `@sousvide/player/transcript`              | The caption cue and track types                                                                    |
| `@sousvide/player/ump`                     | Readers for UMP varints, the framing of a SABR response                                            |
| `@sousvide/player/ui/swipe-down`           | How far a touch moves before it counts as a drag, for gestures the page adds around the player     |

Modules use relative imports and do not depend on the app or its `#/…` aliases. Types the server
needs (`@sousvide/player/playback`, for one) are imported from here by the app's server code too, so
a module both sides import must stay free of browser-only and server-only imports. The engine takes
only types from `@sousvide/player/diagnostics`: its schema is arktype, which stays out of the browser.

Don't add `peerDependencies`, for the reason [@sousvide/ui](../ui/README.md) gives: the app provides
Svelte, which is only a `devDependency` here, for the package's checks.

`@sousvide/player/testing/engine` and `@sousvide/player/testing/factories/*` are for specs only: the
engine's test harness and the factories for the package's types, which the app's specs share (its
ticket specs run the engine against the app's own backend).

A player is whatever its children declare: `Player` holds the context, and each part (`Player.Video`,
`Player.Controls`, `Player.ProgressBarSegment`, `Player.Keyboard` and the rest in `src/ui/index.ts`)
draws or switches on one piece while it's rendered. Segments and skips register with the player, so
they can go anywhere inside it.

```svelte
<Player videoId={id} {title} {poster} {backend}>
	<Player.Video />
	<Player.Captions />
	<Player.Controls>
		<Player.PlayButton />
		<Player.Time />
		<Player.Spacer />
		<Player.FullscreenButton />
		<Player.ProgressBar>
			<Player.ProgressBarPreview {storyboard} />
		</Player.ProgressBar>
	</Player.Controls>
	{#each chapters as chapter}
		<Player.ProgressBarSegment start={chapter.start} end={chapter.end} label={chapter.title} />
	{/each}
	<Player.Keyboard />
</Player>
```

The UI's Tailwind classes are compiled by the app, whose stylesheet lists `src/ui` as a source.

From the repository root, `bun run check` type-checks (svelte-check for the components), formats and lints the package and
`bun run test` runs its specs, which sit next to the code on `bun:test` and build a DOM with
`happy-dom` where they need one.
