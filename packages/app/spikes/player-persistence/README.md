# Spike: does a playing video survive ClientRouter navigation? (#74)

**Not for merging.** The real `@sousvide/player` (Shaka engine) sits in a layout host with
`transition:persist`, on a static two-page Astro site with the real `ClientRouter`. It plays synthetic
media made on this machine and goes watch → home → watch by link clicks while it plays. The page drives
and measures itself, so stock browsers need no automation. Every run is in [results](results).

## Findings (2026-12-22, macOS 26.6.2, Astro 7.5.2)

Playback survives in every desktop browser tested, including Safari's detach and reattach.
A completed physical iPhone run on 2026-12-23 also passed both navigation checks.

| Browser                           | How Astro moved the host                  | Paused | Playhead vs wall clock¹ | `blob:` source, element | Buffer grew after each swap |
| --------------------------------- | ----------------------------------------- | ------ | ----------------------- | ----------------------- | --------------------------- |
| Safari 26.6.2, ManagedMediaSource | Detached twice per swap (no `moveBefore`) | Never  | ±1 ms                   | Same                    | Yes                         |
| Firefox 162                       | `moveBefore`                              | Never  | ±12 ms                  | Same                    | Yes                         |
| Firefox 162, `moveBefore` removed | Detached twice per swap                   | Never  | ±34 ms                  | Same                    | Yes                         |
| Chrome 159                        | `moveBefore`                              | Never  | 0 ms                    | Same                    | Yes                         |
| Chrome 159, `moveBefore` removed  | Detached twice per swap                   | Never  | 0 ms                    | Same                    | Yes                         |
| iOS 26.5 **Simulator**, Safari    | Detached twice per swap                   | Never² | ±1 ms                   | Same²                   | Yes²                        |
| **iPhone, physical**, Safari      | Detached twice per swap (no `moveBefore`) | Never  | ±1 ms                   | Same                    | Yes                         |

Three runs per row (desktop Safari: seven; physical iPhone: one completed run), two swaps per run.

¹ The largest drift either way, from 1 s before to 3 s after each swap. A stop in playback would show as
that much lag; Firefox drifts by the same few tens of ms with a host that never moves.
² Three warm runs. An earlier run right after booting the simulator lost its source: WebKit killed its
own hung GPU process (`GPUProcessProxy::gpuProcessExited: reason=Unresponsive`), and the source was gone
about 110 ms before the swap began. Kept as `ios-sim-cold-gpu-crash.json`.

### Physical iPhone and screen lock (2026-12-23)

One completed audible run in Safari on a physical iPhone, using ManagedMediaSource:
[recorded result](results/iphone-lock-retry-20261223.json). The local blob URL was redacted consistently
in the JSON; the original was identical at all three lock checkpoints.

- Watch → home → watch: no `pause`, `waiting` or `emptied` events during navigation; zero paused/hidden
  samples, unchanged video element and source, no backward seek, and buffer growth on both swaps.
  Each swap detached the host twice; the swaps took 10 ms and 3 ms, with zero measured lag.
- Screen locked for 66.109 s: playback paused at 136.633 s and was at 136.680 s on return. The tester
  heard no sound while locked. The source was unchanged, playback resumed automatically (including
  sound, confirmed by the tester), and reached 146.421 s roughly ten seconds later. The buffer grew
  from 152 s to 176 s.
- Navigation persistence passed. Lock/unlock recovery passed, but continuous playback while the
  screen is locked did not. This is not evidence of background audio support.
- This is one synthetic-media run, not a guarantee for all devices or actual playback paths.
  Audible gaps during the two navigation swaps were not separately confirmed.

### What the player host (#78) can rely on

- `transition:persist` on the host was sufficient on desktop and in the completed physical iPhone run.
  `play()` on `astro:after-swap` had nothing to recover during navigation.
- A host outside `<main>` **is still moved** on every navigation: Astro replaces the whole `<body>` and
  carries persisted elements across. Without `moveBefore` that is two detaches. So "never a DOM move" in
  #78 doesn't hold with `transition:persist` alone, though the move did no harm here.
- Every page the player should survive has to render the host: Astro drops a persisted element whose name
  is missing from the next page.
- Fallback, if a device needs it: an `astro:before-swap` handler that sets `event.swap` to replace only
  `<main>` (`?host=still`, `keepHostStill` in [record.ts](src/record.ts)). The host was never detached and playback was equally
  continuous. The cost: the header, the footer and anything else outside `<main>` stop updating on
  navigation unless the handler swaps them too.

### Limits

- The initial physical iPhone attempt was inconclusive: requests stopped before a complete result
  was saved. A subsequent attempt also lost access to the fixture when the test server stopped.
  The successful retry above is the evidence for the physical-device result. The simulator was sent
  to the background for 42 s, muted (`ios-sim-background.json`); it paused and resumed, but that was not
  a screen lock.
- Audible gaps during navigation were not confirmed, and Safari and Chrome may smooth `currentTime` between updates.
  "No gap" means the media clock kept pace and no `pause` or `waiting` fired around a swap. Safari refused autoplay with sound in most runs: `safari-persist-6.json` is the audible one.
- Whether the picture skips wasn't observed. In Safari the longest interval between
  `requestVideoFrameCallback` calls around a swap was 86–170 ms, and 90–193 ms with the still host, against
  36–89 ms while no swap ran. So a gap appears without a detach too; whether a detach adds to it is not known.
- `firefox-still-2` and `-3`, both controls, ran partly or wholly in a hidden tab (`hiddenSamples`).
- The `ios-sim-persist` and `-still` runs predate two fixture changes: the `hiddenSamples` field and the AirPlay source,
  which the engine doesn't use on an iPhone. All but `ios-sim-background` predate a lint clean-up of the fixture; one run per
  desktop browser afterwards gave the same outcome.
- The fixture is not the app: no real watch page, YouTube media, SABR, live, DRM or AirPlay session.

## Run it

```sh
./build.sh            # from this folder; the first run makes the media (macOS, ~2 min)
bun serve.ts          # http://127.0.0.1:4474
```

Open `/watch?matrix=<browser>` and keep the tab visible. Each run saves `results/<browser>-<case>.json`.

### On an iPhone

1. Run `HOST=0.0.0.0 bun serve.ts` and put the phone on the same network. It serves only this folder's build.
2. In Safari, open `http://<mac-ip>:4474/watch?label=iphone-lock&gesture=1&lock=1`.
3. Tap to start, with the sound on. Listen for a gap at about 7 s and again about 20 s later.
4. When the page says so, lock the phone, wait 30 s or more, unlock and return to Safari for 10 s.
   Note whether the sound went on while it was locked.
5. The page shows `Saved`, and the result is in `results/iphone-lock.json`. The server also prints the
   playhead every 2 s, so a run that dies midway shows where.

The navigations pass when `sameElement` and `sameSource` are true, `pausedSamples` is 0, `wentBack` is false,
`bufferGrewTo` is above `bufferEnd` for both swaps, and `events` has no `pause`, `waiting` or `emptied` from
the first `swapped to` up to `navigations done`. These cover the time before the lock only.

The lock is separate. It counts when `lock.longEnough` is true (30 s). Compare `time`, `paused` and
`src` in `lock.atLock`, `lock.atUnlock` and `lock.tenSecondsLater` to see whether playback went on while
locked, and whether it resumed.
