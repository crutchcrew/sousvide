# Benchmarks

`bench/` measures a running sousvide stack (the TS app, or the Rust engine in front of it) against a
local mock of YouTube's media and image hosts. No request leaves the machine. It is the benchmark
gate for each milestone in [`engine/PLAN.md`](../engine/PLAN.md).

## Running

Prerequisites, all at the repository root. The harness builds nothing itself, so a stale build is
what gets measured:

```sh
bun install
bun run build:app                                # after every change under packages/app
(cd engine && cargo build --release -j4)         # only for --stack engine
```

Then:

```sh
bun bench/run.ts --stack ts --label my-change                  # every scenario, 3 runs each
bun bench/run.ts --stack engine --scenarios media,images --runs 3 \
  --compare bench/results/baseline-ts-m0.json --label engine-m1
bun bench/compare.ts bench/results/a.json bench/results/b.json # markdown table of deltas
```

| flag          | meaning                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `--stack`     | `ts` (`bun src/start.ts`) or `engine` (`engine/target/release/sousvide-engine`). Default `ts`. |
| `--scenarios` | Comma list of `pages`, `api-json`, `media`, `images`, `maintenance`. Default: all.             |
| `--label`     | Output name: `bench/results/<label>.json`. Default `<stack>-<timestamp>`.                      |
| `--runs`      | Measured runs per case. Default 3. Each run reuses the same server process.                    |
| `--compare`   | A reference result; also writes `bench/results/<label>.md` with the deltas and prints it.      |
| `--quick`     | Short warmups and windows, for checking the harness, not for numbers.                          |
| `--keep`      | Keep the run's database, backups and image cache (they are deleted otherwise).                 |
| `--cases`     | Comma list of substrings: only the cases whose name contains one (`--cases account-refresh`).  |

The full suite with 3 runs takes about 7 minutes; `--quick --runs 1` takes under a minute. Before
starting, the runner checks that the app is built, that the engine binary exists for `--stack
engine`, and that its ports are free, and stops with a one-line message if not.

`bun bench/lib/serve.ts [ts|engine]` starts the mock and a stack on the same ports and prints a
signed-in cookie, for poking at routes by hand; Ctrl-C stops both.

### Ports and files

- 18100: the public listener (`SOUSVIDE_PORT`). 18101: the engine's internal Astro port
  (`SOUSVIDE_WEB_PORT`), unused by `--stack ts`. 18150: the mock upstream. `BENCH_PORT_BASE=<port>`
  moves all three (base, base + 1, base + 50), so two harnesses can run on one machine;
  `BENCH_MOCK_PORT=<port>` puts the mock elsewhere, to keep all three in a range narrower than 51.
- `bench/.data/` (gitignored): the seeded template database, and per label in `runs/<label>/` the
  run's database, `server.log` and `mock.log`. Server logs keep every request.
- `bench/.cache/` (gitignored): generated image fixtures.
- `bench/results/`: committed results. The runner formats what it writes, so it passes
  `bun run check` as written.

### Reading a result

Each case has `runs` (one object per run) and `summary` (median, min and max over runs) of:

- `latencyP50/P90/P99/Max/Mean` (ms, request start to last body byte), `ttfbP50/P99` (ms, to the
  first body chunk; media cases only), `rps`, `mibPerSec`;
- `errors` (network errors and timeouts) and `non2xx`, with `statusCounts`;
- `serverRssPeakMiB` and `serverCpuPct`: the server's whole process tree (for the engine, the engine
  plus the Bun process it spawns), sampled with `ps` every 250 ms during the measured window;
  `serverCpuMsPerRequest`;
- `clientCpuPct` (the load generator, per client process) and `mockCpuPct`, to show that neither is
  the bottleneck;
- `extra`: case-specific numbers (see maintenance).

`compare.ts` prints the median with the min–max range. Δ = (b − a) / a. ✅ or ❌ marks a change whose
min–max ranges don't overlap; `~` means they overlap, so the difference is within run-to-run noise.
`mockOther` in a result lists requests that reached the mock's catch-all (see below).

## Scenarios

The runner signs in through the real `POST /signin` form as the first seeded user (`perf_user_0`)
and signs in again every 8 minutes, before the 10-minute access token expires. The database is
`packages/app/perf/seed.ts`'s, seeded once and copied per run: 1 000 users (all onboarded), 2 000
channels, 40 000 videos, 300 subscriptions and 100 history rows per user. Load is closed-loop: each
connection sends its next request when its last one finishes.

| case                       | what                                                                                                                                                                                                                                    | connections |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------: |
| `pages/home`               | `GET /`, server-rendered. The feed loads client-side, so this is the page shell.                                                                                                                                                        |           1 |
| `pages/watch`              | `GET /watch?v=perf0000000`. Offline, the video lookup fails and the page renders its unavailable fallback (as in `perf/`).                                                                                                              |           1 |
| `pages/history`            | `GET /feed/history`                                                                                                                                                                                                                     |           1 |
| `pages/latest`             | `GET /feed/subscriptions?tab=latest`                                                                                                                                                                                                    |           1 |
| `api-json/playlists`       | `GET /api/playlists`                                                                                                                                                                                                                    |           8 |
| `api-json/history`         | `GET /api/playlists/HLperf000000000000`                                                                                                                                                                                                 |           8 |
| `api-json/subscriptions`   | `GET /api/subscriptions`                                                                                                                                                                                                                |           8 |
| `api-json/auth-feed`       | `GET /api/v1/auth/feed` (Invidious API)                                                                                                                                                                                                 |           8 |
| `api-json/feed`            | `GET /api/feed`                                                                                                                                                                                                                         |           8 |
| `media/ceiling-8mib`       | The same 8 MiB ranges straight from the mock, no server: the client's and mock's ceiling.                                                                                                                                               |           8 |
| `media/proxy-8mib`         | `GET /player/proxy/videoplayback`, 8 MiB `Range` requests over a 64 MiB stream, users 1–100.                                                                                                                                            |           8 |
| `media/videoplayback-8mib` | Signed Invidious `GET /videoplayback`, same ranges, users 101–200.                                                                                                                                                                      |           8 |
| `media/proxy-ttfb`         | `GET /player/proxy/videoplayback`, 64 KiB ranges, users 201–500: per-request overhead and time to first byte.                                                                                                                           |           1 |
| `images/vi`                | `GET /vi/<id>/<size>.jpg`, 32 videos × 4 sizes: a pass-through, no cache.                                                                                                                                                               |           8 |
| `images/transform-cold`    | `GET /_image?href=…/maxresdefault.jpg&w=480&h=270&f=webp` with a new video id every request: fetch, sharp and a cache write.                                                                                                            |           4 |
| `images/transform-warm`    | The same transform for 32 ids already in the disk cache.                                                                                                                                                                                |           8 |
| `maintenance/history-page` | `GET /feed/history` while `cache-prune` (with 3 idle channels × 100 videos to prune, audit 22) and then `db-maintenance` (optimize, checkpoint, a backup and its checks: `VACUUM INTO` in TS, the online backup API in the engine) run. |           2 |

Media cases spread their load over 100 or 300 users, minted directly with the app's token service
(`lib/mint.ts`), because the proxy allows each subject 6 concurrent streams and a 120-request burst.
Media and image cases run 2–4 client processes so the client is not what saturates.

`maintenance/history-page` triggers the jobs through `POST /api/bench/jobs/<name>` (below) 2 s and
again 1 s after `cache-prune` finishes, in a 12 s window. Its `extra` has `cachePruneMs`, `dbMaintenanceMs`, `jobsFailed`, and
the latency of requests that overlapped a job (`duringP50/P99/Max`, `duringRequests`) against the
rest (`outsideP50/P99/Max`), and the same for each job on its own (`pruneRequests/P99/Max`,
`backupRequests/P99/Max`), since behind the engine the two can run in different processes.

## The mock upstream

`lib/mock-upstream.ts` serves, under a path prefix per upstream family:

- `/googlevideo/videoplayback[/…]`: deterministic random bytes, `clen` long (64 MiB here). `GET` and
  `HEAD`, a `Range` header (206 with `Content-Range`, 416 past the end) or a `range=` query (200), and
  `POST` (a 64 KiB UMP-shaped body).
- `/ytimg/vi[_webp]/<id>/<name>.(jpg|webp)`: generated JPEG or WebP thumbnails at YouTube's sizes
  (`maxresdefault` is a 1280×720, about 100 KB JPEG); `/ytimg/sb/<id>/storyboard3_L<n>/M<n>.jpg`:
  storyboards.
- `/ggpht/…`: a 176×176 avatar for any path.
- Anything else: 404, counted by path (digits replaced with `N`) in `GET /__mock` and in the
  result's `mockOther`.
  With no internet, the app still calls youtubei.js (player, next, browse), Return YouTube Dislike
  and SponsorBlock; those land here and fail fast.

## `SOUSVIDE_UPSTREAM_OVERRIDE`

The harness points the stack at the mock with this variable. Both stacks implement it with these
rules; `packages/app/src/server/upstream-override.ts` is the TS side.

- It is read only when `SOUSVIDE_BENCH=1`. Otherwise it is ignored and nothing changes a request.
- The value is a comma-separated list of `pattern=base`. Whitespace around entries, patterns and
  bases is trimmed; empty entries are skipped.
- `pattern` is one of (case-insensitive):
  - a hostname, `i.ytimg.com`: that host only;
  - `*.` and a domain, `*.googlevideo.com`: any subdomain at any depth (`a.googlevideo.com`,
    `a.b.googlevideo.com`), but not `googlevideo.com` itself;
  - `*`: any host.
- `base` is an absolute `http:` or `https:` URL with no credentials, query or fragment. It may have a
  path.
- The most specific pattern wins: an exact hostname, then the longest matching `*.` domain, then `*`.
  A URL that matches nothing is left alone.
- A matched URL becomes: the base's scheme, host and port; the base's path with trailing slashes
  removed; then the original path and query. The original scheme and port are dropped. The fragment
  is never sent. `https://rr1---sn-x.googlevideo.com/videoplayback?id=1` with
  `*.googlevideo.com=http://127.0.0.1:18150/googlevideo` becomes
  `http://127.0.0.1:18150/googlevideo/videoplayback?id=1`.
- Any malformed entry, or a pattern given twice, stops the server at startup with an error that
  starts `SOUSVIDE_UPSTREAM_OVERRIDE:`, so a typo can't send benchmark traffic to YouTube.
- It applies to every outbound request the server makes: `upstreamFetch` (media proxy,
  `/videoplayback`, AirPlay) and the process's `fetch` (images, Astro's `/_image`, youtubei.js,
  third-party APIs). Request method, headers and body are kept. A response keeps the original URL
  (`response.url`), so host allow-lists such as Astro's `remotePatterns` still pass. Redirects the
  target answers are followed against the target, not mapped again.

The harness sets:

```text
*.googlevideo.com=http://127.0.0.1:18150/googlevideo,
*.ytimg.com=http://127.0.0.1:18150/ytimg,
yt3.ggpht.com=http://127.0.0.1:18150/ggpht,
yt3.googleusercontent.com=http://127.0.0.1:18150/ggpht,
*=http://127.0.0.1:18150/other
```

## Bench mode

`SOUSVIDE_BENCH=1` also enables `POST /api/bench/jobs/<name>`: it runs the background job `<name>`
now, off its schedule, and answers its stats as JSON once it finishes (404 for an unknown job, or
when bench mode is off). Like every write, it needs a signed-in cookie and a same-origin `Origin`
header. Behind the engine, a job the engine runs itself (`jobs:<name>`, `engine/README.md`) is run
and answered by the engine, with the same rules and JSON; every other job goes through to Bun.

## How the stack is started

`lib/env.ts` holds the whole environment: `appEnv()` (the variables both stacks get: `NODE_ENV`,
`SOUSVIDE_BENCH`, the override, database path and data dir, a fixed `SOUSVIDE_AUTH_SECRETS`, host,
port, public access, open registration, the Invidious API on, AIsList off) and `engineLaunch()`, the
one function to adjust when the engine's command line or variables change. It currently runs
`engine/target/release/sousvide-engine` with the app's environment plus `SOUSVIDE_WEB_PORT=18101`,
from `packages/app`, as `engine/PLAN.md` describes the engine spawning `bun src/start.ts`.

## Limitations

- Results are from one machine and are only comparable with results from the same machine under
  similar load. Each result records the CPU, core count, memory, Bun version and load average at the
  start, and the git commit; check them before comparing. Other work on the machine (compilers, other agents) shows up
  as noise and as wider min–max ranges.
- Offline, the watch page renders its unavailable fallback and the home page is a shell; they measure
  the render path, not a real video page or feed. youtubei.js calls fail against the mock's 404s.
- The mock is a single Bun process. `media/ceiling-8mib` shows its ceiling (about 3.9 GiB/s for
  8 MiB ranges on an M1); a stack close to it is measuring the mock.
- Under concurrency, media time to first byte includes queueing in the server and the mock; use
  `media/proxy-ttfb` for per-request overhead.
- RSS and CPU come from `ps` sampled every 250 ms, so short peaks can be missed, and CPU is rounded to
  ps's resolution.
- The maintenance case triggers each job once per run in a 12 s window, so its `during*` numbers rest
  on a handful of requests: read `duringMax` and the job durations, not the percentiles.
- Runs reuse one server process per invocation; caches, the image disk cache and SQLite pages are
  warm after the first case that touches them. Image transforms in `transform-cold` use fresh ids in
  every run.
- `engineLaunch()` is written from `engine/PLAN.md` before the engine exists; check its variables
  when the engine's first release lands.
