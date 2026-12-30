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
| `@sousvide/player/engine/storage`          | What the device remembers: volume, caption style, protocol, bandwidth, decode limits, ambient glow |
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
| `@sousvide/player/heatmap`                 | The `PlayerHeatmap` type: how often each moment of a video is replayed                             |
| `@sousvide/player/transcript`              | The caption cue and track types                                                                    |
| `@sousvide/player/ump`                     | Readers for UMP varints, the framing of a SABR response                                            |
| `@sousvide/player/ui/sleep-timer`          | `sleepTimer`: the timer itself, for what must stop with the player, such as a queue                |
| `@sousvide/player/ui/swipe-down`           | How far a touch moves before it counts as a drag, for gestures the page adds around the player     |

## Composing a player

`Player` is the root: it holds the context, and the player is whatever its children declare. A part
that isn't rendered isn't there: without `Player.Keyboard` the keys do nothing, and without
`Player.Controls` there is a bare picture. The app's own composition is
[watch-player.svelte](../app/src/features/player/client/watch-player.svelte); a smaller one:

```svelte
<script lang="ts">
	import { Player, type PlayerSpec } from '@sousvide/player'
	import type { PlayerBackend } from '@sousvide/player/backend'
	import type { Chapter } from '@sousvide/player/chapters'

	import SavePosition from './save-position.svelte'

	interface Props {
		spec: PlayerSpec
		backend: PlayerBackend
		chapters: readonly Chapter[]
	}

	let { spec, backend, chapters }: Props = $props()
</script>

<Player {spec} {backend}>
	<Player.Video />
	<Player.Loading />
	<Player.Error />

	{#each chapters as chapter, index (index)}
		<Player.ProgressBarSegment
			start={chapter.start}
			end={chapters[index + 1]?.start ?? Number.POSITIVE_INFINITY}
			label={chapter.title}
		/>
	{/each}

	<SavePosition />

	<Player.Controls>
		<Player.PlayButton />
		<Player.Volume />
		<Player.Time />
		<Player.Spacer />
		<Player.Settings>
			<Player.SettingsQuality />
			<Player.SettingsSpeed />
		</Player.Settings>
		<Player.FullscreenButton />
		<!-- Last, so the seek slider comes after the buttons in the tab order. -->
		<Player.ProgressBar />
	</Player.Controls>

	<Player.Keyboard />
	<Player.TapSeek />
</Player>
```

Declare `Player.Video` before the overlays, which paint over it.

### `Player`

| Prop              | Type                                                                    | Default      | What it does                                                                                               |
| ----------------- | ----------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------- |
| `spec`            | `PlayerSpec`                                                            | required     | The video to play                                                                                          |
| `backend`         | `PlayerBackend`                                                         | required     | [Everything the engine asks the server](#the-backend)                                                      |
| `localPosition`   | `(videoId: string) => boolean`                                          | `() => true` | Whether to keep the viewer's position in that video in this browser and resume from it. Asked at each save |
| `seekStep`        | `number`                                                                | `10`         | Seconds the arrow keys, media keys and side taps skip                                                      |
| `quality`         | `string`                                                                | `'auto'`     | The preferred quality: a level such as `1080p`, `auto` or `max`                                            |
| `cellularQuality` | `string`                                                                | `'auto'`     | The same, on a cellular connection                                                                         |
| `minimumQuality`  | `string`                                                                | `'144p'`     | The lowest quality to play                                                                                 |
| `diagnostics`     | `() => Promise<DiagnosticsListener>`                                    | none         | Loads what the engine reports playback diagnostics to; playback goes on without it if it fails             |
| `loadCues`        | `(videoId: string, track: TranscriptTrack) => Promise<TranscriptCue[]>` | none         | Loads the cues of one of a video's caption tracks                                                          |
| `class`           | `string`                                                                | none         | Added to the root element                                                                                  |
| `children`        | `Snippet`                                                               | none         | The parts, and features that read the player's context                                                     |

`spec` and `class` follow their props. The other options are fixed for the player's lifetime: to change
them, render a new player (`{#key …}`).

### `PlayerSpec`

One video. A `spec` with another `videoId` takes the place of the loaded video on the same `<video>`
element: its engine and state go, and the new one loads. With the same `videoId` nothing reloads, so
a change to the rest of the spec waits for the next video. `PlayerState.load(spec)` does the same from
code.

| Field            | Type                                                       | Default  | What it does                                                                                                                                        |
| ---------------- | ---------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `videoId`        | `string`                                                   | required | The video's id                                                                                                                                      |
| `type`           | `'video' \| 'short' \| 'vod' \| 'livestream' \| 'station'` | required | A `livestream` never flashes a timer before the engine knows; a `station` is a 24/7 stream with nothing to seek, so no progress bar                 |
| `title`          | `string`                                                   | required | The player's accessible name                                                                                                                        |
| `poster`         | `string`                                                   | required | The image shown while the video loads                                                                                                               |
| `storyboard`     | `StoryboardSource \| null`                                 | `null`   | The frames `Player.ProgressBarPreview` shows                                                                                                        |
| `heatmap`        | `PlayerHeatmap \| null`                                    | `null`   | The graph `Player.ProgressBarHeatmap` draws; the seek bar's label says "Most replayed" at its peak                                                  |
| `captions`       | `readonly TranscriptTrack[]`                               | `[]`     | The video's caption tracks; none without `loadCues`                                                                                                 |
| `startTime`      | `number`                                                   | none     | Where to start, in seconds; a live stream takes a negative offset from the edge                                                                     |
| `resumePosition` | `number \| null`                                           | `null`   | Where to resume, in seconds, unless the viewer had all but finished the video. Read only where `localPosition` is off, and `startTime` wins over it |
| `autoplayed`     | `boolean`                                                  | `false`  | Nobody chose this start: a queue or Autoplay advance                                                                                                |

### Parts

A part takes no props unless the table names them. All of them must sit inside `Player`.

**Picture**

| Part             | Props    | What it does                                                                                                    |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `Player.Video`   |          | The `<video>`, the poster until it loads, and the surface the gesture parts listen on. Nothing plays without it |
| `Player.Ambient` | `class?` | Lights the page around the player with the video's colors, in dark mode; `class` goes on the glow's box         |

**Control bar**

| Part                        | Props                                         | What it does                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Player.Controls`           | `children?`                                   | The bar along the bottom, with its children in a row; hides while playback runs idle                                                                                                                                                             |
| `Player.PlayButton`         |                                               | Play or pause                                                                                                                                                                                                                                    |
| `Player.Volume`             |                                               | Mute, and the volume range                                                                                                                                                                                                                       |
| `Player.Time`               |                                               | Current time and duration; nothing for a live stream or a station                                                                                                                                                                                |
| `Player.LiveButton`         |                                               | Goes to the live edge; a label on a station, nothing on a video                                                                                                                                                                                  |
| `Player.Spacer`             |                                               | Takes up the room in the row, so what follows sits at the right end                                                                                                                                                                              |
| `Player.PipButton`          |                                               | Picture-in-picture, where the browser has it                                                                                                                                                                                                     |
| `Player.AirplayButton`      |                                               | Safari's AirPlay picker, while there is a target                                                                                                                                                                                                 |
| `Player.FullscreenButton`   |                                               | Enters or leaves fullscreen                                                                                                                                                                                                                      |
| `Player.QualityBadge`       | `height?: number \| string \| null`           | "HD", "2K" or "4K" for `height`, or for the level playing without it. `Player.Settings` already has one on its gear                                                                                                                              |
| `Player.ProgressBar`        | `segmentsOnHover?`, `seekHover?`, `children?` | The seek bar along the player's bottom edge, under the row; none on a station. `segmentsOnHover` hides colored segments until it is hovered, focused or dragged (on touch they always show); `seekHover` shows the hover state without a pointer |
| `Player.ProgressBarPreview` |                                               | The spec's `storyboard` frame under the pointer; goes inside `Player.ProgressBar`                                                                                                                                                                |
| `Player.ProgressBarHeatmap` |                                               | The spec's `heatmap` as a graph above the seek bar while it is hovered, focused or dragged (on touch with the controls); nothing for a live stream. Goes inside `Player.ProgressBar`                                                             |
| `Player.ProgressBarSegment` | `start`, `end`, `label?`, `color?`            | A range on the seek bar, in seconds: a chapter, or with a CSS `color` a marked range (a point when `start` equals `end`). Goes anywhere in the player                                                                                            |

**Settings**

| Part                        | Props                              | What it does                                                        |
| --------------------------- | ---------------------------------- | ------------------------------------------------------------------- |
| `Player.Settings`           | `children?`                        | The gear and the menu it opens, which holds the parts below         |
| `Player.SettingsQuality`    |                                    | The quality slider                                                  |
| `Player.SettingsSpeed`      |                                    | The playback speed slider                                           |
| `Player.SettingsStream`     |                                    | The protocol to stream over, when the video has more than one       |
| `Player.SettingsCaptions`   |                                    | The caption track or Off, and the caption style, when there are any |
| `Player.SettingsAudio`      |                                    | The audio language, when the video has more than one                |
| `Player.SettingsAmbient`    |                                    | Turns the glow of `Player.Ambient` on and off, in dark mode         |
| `Player.SettingsLoop`       |                                    | Loops a video; nothing for a live stream or a station               |
| `Player.SettingsSleepTimer` |                                    | When `Player.SleepTimer` stops the video, and what's left           |
| `Player.SettingsFullscreen` |                                    | The other fullscreen the device offers, where there is one (iPhone) |
| `Player.SettingsSeparator`  |                                    | A line between groups                                               |
| `Player.SettingsItem`       | `onselect: () => void`, `children` | A row of the page's own                                             |

**Overlays**

| Part                        | What it does                                               |
| --------------------------- | ---------------------------------------------------------- |
| `Player.Captions`           | The caption lines, which the viewer can drag               |
| `Player.SeekIndicator`      | The total of a run of skips, near the edge they go towards |
| `Player.PlayPauseIndicator` | The pause icon in the middle of the picture; not on touch  |
| `Player.SpeedIndicator`     | The rate a press-and-hold plays at                         |
| `Player.Loading`            | A spinner while the video loads or buffers                 |
| `Player.Error`              | What went wrong, across the top                            |

**Behavior.** These render nothing, but for the sleep timer's notice; each works for as long as it is there.

| Part                  | Props                                       | What it does                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Player.Keyboard`     |                                             | Anywhere on the page, left and right seek, up and down change the volume and space plays or pauses. `f` toggles fullscreen only where the Fullscreen API is missing, and Esc leaves the in-page fullscreen used there |
| `Player.MediaSession` |                                             | Hardware and OS media keys seek                                                                                                                                                                                       |
| `Player.SleepTimer`   |                                             | Stops the video when the time picked in `Player.SettingsSleepTimer` is up, fading the volume before it, and says so. The timer outlives the player, for the next one on the page                                      |
| `Player.TapSeek`      |                                             | A click plays or pauses, a tap shows or hides the controls, a double tap on a side seeks, a double-click in the middle toggles fullscreen                                                                             |
| `Player.HoldSpeed`    |                                             | Pressing and holding the picture plays at 2x; on touch, sliding sideways changes the rate                                                                                                                             |
| `Player.SwipeDown`    |                                             | A swipe down on the picture leaves fullscreen                                                                                                                                                                         |
| `Player.ScrollLock`   |                                             | The page behind the in-page fullscreen doesn't scroll                                                                                                                                                                 |
| `Player.Skip`         | `start`, `end`, `mode?: 'auto' \| 'prompt'` | Skips a range, in seconds: `auto` when playback runs into it, `prompt` (the default) on a forward seek inside it                                                                                                      |

### Features and events

A component inside `Player` gets the player with `getPlayerContext()`, called while it initializes.
It returns the `PlayerState` every part reads: reactive state (`currentTime`, `paused`, `live`,
`status`, …) and the actions (`togglePlay`, `seekTo`, `setVolume`, …).

`player.on(name, handler)` listens to an event and returns the function that stops it, so an effect
can return it:

```svelte
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	const player = getPlayerContext()

	$effect(() =>
		player.on('position', ({ videoId, seconds }) => {
			localStorage.setItem(`position:${videoId}`, `${seconds}`)
		}),
	)
</script>
```

| Event          | Payload                         | When                                                                                                                                                                                                                     |
| -------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `videochange`  | `{ videoId }`                   | A video starts loading, the first one or another in its place                                                                                                                                                            |
| `firstplaying` | `{ videoId }`                   | The video plays for the first time                                                                                                                                                                                       |
| `position`     | `{ videoId, seconds, leaving }` | A moment to save the position at: every 10 seconds of playback, a pause, the end, and with `leaving: true` when the page is hidden or closed or another video takes its place. Never before the first play or while live |
| `ended`        | `{ videoId }`                   | The video ended                                                                                                                                                                                                          |

There are no callback props: `PlayerEventMap` is the whole list.

### The backend

The engine knows no routes, headers or documents. `PlayerBackend`
([src/backend.ts](src/backend.ts)) is everything it asks the server, and the app's is
[AppPlayerBackend](../app/src/features/player/client/backend.ts).

| Member                                 | Answers                                                                                                                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playback(videoId, protocol, request)` | The `Playback` over `protocol`, or over the best one when it is undefined. Rejects with a `PlayerError` when trying again can't help, any other error when it can |
| `access()`                             | The access requests carry now, or null when the server needs none. The same object until the access changes                                                       |
| `renewAccess(request)`                 | A renewal of the access: `{ hold }` to take the new one, or `{ retry }`, whether to try again                                                                     |
| `headers()`                            | The headers every request to the server carries                                                                                                                   |
| `reloadSabr(videoId, context, signal)` | The server's `Response` to a SABR reload, which holds a `SabrReload` when it's ok; a 401 is the access running out                                                |
| `canMintPoToken(videoId, signal)`      | Whether the server can mint a PO token now, after it couldn't for the playback                                                                                    |
| `requestUrl(url)`                      | The URL to request `url` at, since stream URLs go through the server                                                                                              |
| `liveSegmentUrl(videoId, itag)`        | The URL of a live VP9 level's segments, which the engine follows with the segment number                                                                          |
| `requestKind(url)`                     | What a request was for (`media`, `manifest` or `server`), or null when it didn't go to the server                                                                 |
| `reachable(signal)`                    | Whether the server answers, once requests have failed for a while                                                                                                 |

A spec can stand in for it with `fakeBackend` from `src/engine/engine-backend-test-harness.ts`.

## Boundaries

Modules use relative imports and do not depend on the app or its `#/…` aliases. Types the server
needs (`@sousvide/player/playback`, for one) are imported from here by the app's server code too, so
a module both sides import must stay free of browser-only and server-only imports. The engine takes
only types from `@sousvide/player/diagnostics`: its schema is arktype, which stays out of the browser.

`src/conventions.spec.ts` fails on an import from `#/`, `#tests/`, `@sousvide/app` or `astro:*`, on a relative
path that leaves the package, and on a string with an app route in it (`/api/`, `/player/`). What the
player needs from a route goes through the backend or a prop. Comments may name routes, and specs and
their harnesses may stand in for them.

Don't add `peerDependencies`, for the reason [@sousvide/ui](../ui/README.md) gives: the app provides
Svelte, which is only a `devDependency` here, for the package's checks.

`@sousvide/player/testing/engine` and `@sousvide/player/testing/factories/*` are for specs only: the
engine's test harness and the factories for the package's types, which the app's specs share (its
ticket specs run the engine against the app's own backend).

The UI's Tailwind classes are compiled by the app, whose stylesheet lists `src/ui` as a source.

From the repository root, `bun run check` type-checks (svelte-check for the components), formats and lints the package and
`bun run test` runs its specs, which sit next to the code on `bun:test` and build a DOM with
`happy-dom` where they need one.
