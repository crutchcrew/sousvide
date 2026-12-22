# Spike: does a playing video survive ClientRouter navigation? (#74)

**Not for merging.** The real `@sousvide/player` (Shaka engine) sits in a layout host with
`transition:persist`, on a static two-page Astro site with the real `ClientRouter`. It plays synthetic
media made on this machine and goes watch → home → watch by link clicks while it plays. The page drives
and measures itself, so stock browsers need no automation. Every run is in [results](results).

## Findings (2026-12-22, macOS 26.6.2, Astro 7.5.2)

Playback survives in every desktop browser tested, including Safari's detach and reattach.

| Browser                           | How Astro moved the host                  | Paused | Playhead behind the wall clock¹ | `blob:` source, element | Buffer grew after each swap |
| --------------------------------- | ----------------------------------------- | ------ | ------------------------------- | ----------------------- | --------------------------- |
| Safari 26.6.2, ManagedMediaSource | Detached twice per swap (no `moveBefore`) | Never  | ≤ 1 ms                          | Same                    | Yes                         |
| Firefox 146                       | `moveBefore`                              | Never  | ≤ 12 ms                         | Same                    | Yes                         |
| Firefox 146, `moveBefore` removed | Detached twice per swap                   | Never  | ≤ 34 ms                         | Same                    | Yes                         |
| Chrome 159                        | `moveBefore`                              | Never  | 0 ms                            | Same                    | Yes                         |
| Chrome 159, `moveBefore` removed  | Detached twice per swap                   | Never  | 0 ms                            | Same                    | Yes                         |
| iOS 26.5 **Simulator**, Safari    | Detached twice per swap                   | Never² | ≤ 1 ms                          | Same²                   | Yes²                        |
| **iPhone, physical**              | Not established                           | —      | —                               | —                       | —                           |

Three runs per row (Safari: seven), two swaps per run.

¹ From 1 s before to 3 s after each swap. A stop in playback stays in this number; Firefox shows the
same few tens of ms with a host that never moves.
² Three warm runs. An earlier run right after booting the simulator lost its source: WebKit killed its
own hung GPU process (`GPUProcessProxy::gpuProcessExited: reason=Unresponsive`), and the source was gone
about 110 ms before the swap began. Kept as `ios-sim-cold-gpu-crash.json`.

### What the player host (#78) can rely on

- `transition:persist` on the host is enough on desktop. `play()` on `astro:after-swap` has nothing to recover.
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

- **iOS on a device, and the 30 s screen lock, are open.** On an iPhone 13 Pro Max (iOS 27.2.1) the page
  loaded, buffered 34 s and requested the home page; then the requests stopped, before any result was
  saved, and the phone was later found locked. That neither passes nor fails. The simulator was only sent
  to the background, muted (`ios-sim-background.json`), which is not a screen lock.
- Nobody listened for a gap, and Safari and Chrome may smooth `currentTime` between updates. "No gap" means the media clock kept pace and no `pause` or `waiting` fired
  around a swap. Safari refused autoplay with sound in most runs: `safari-persist-6.json` is the audible one.
- The picture skips for about 0.1–0.2 s at some swaps in Safari, with the still host too, so the detach
  isn't what causes it.
- `firefox-still-2` and `-3`, both controls, ran partly or wholly in a hidden tab (`hiddenSamples`).
- The `ios-sim-*` runs predate two fixture changes: the `hiddenSamples` field and the AirPlay source,
  which the engine doesn't use on an iPhone. All runs predate a lint clean-up of the fixture; one run per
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

Pass: `sameElement` and `sameSource` true, `pausedAfter` false and `bufferGrewTo` above `bufferEnd` for both
swaps. For the lock, `lock.samples` and `lock.final` show whether it paused and whether it resumed.
