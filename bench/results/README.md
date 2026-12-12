# Benchmark results

Results written by `bun bench/run.ts`; see [`../README.md`](../README.md) for how to run and read
them. Compare a new result with a baseline using `bun bench/compare.ts <baseline.json> <new.json>`,
or `bun bench/run.ts … --compare <baseline.json>`.

## `baseline-ts-m0.json`: the TS stack at M0

**Provisional.** Measured while other agents were compiling on the same machine (load average 4.0
at the start, on 8 cores), so expect noise, and wide ranges in some cases. Rerun it on a quiet
machine before using it as a milestone gate, and compare only with results from the same machine.

- Stack: `--stack ts` (`bun src/start.ts`, production build), commit `2f2a137` on
  `ak/benchmark-harness` (from `rust-experiment` at `2ed20e5`, plus the harness), clean tree.
- Machine: Apple M1, 8 cores, 16 GiB, macOS (Darwin 27.2), Bun 1.4.4.
- `bun bench/run.ts --stack ts --label baseline-ts-m0 --runs 3`: all five scenarios, 3 runs, 367 s.
  No errors and no non-2xx responses in any case.

Median over 3 runs (min–max for p50 and req/s). RSS is the server's peak; CPU is the server's
process tree, where 100% is one core.

| case                       | p50 ms               | p99 ms | req/s               | MiB/s | RSS MiB | CPU % |
| -------------------------- | -------------------- | -----: | ------------------- | ----: | ------: | ----: |
| `pages/home`               | 1.88 (1.47–2.67)     |   6.42 | 471 (272–567)       |  18.4 |     391 |    96 |
| `pages/watch`              | 1.99 (1.98–2.01)     |   8.21 | 455 (400–456)       |  15.6 |     470 |   101 |
| `pages/history`            | 4.85 (4.72–4.94)     |  11.52 | 183 (167–187)       |  54.8 |     547 |   105 |
| `pages/latest`             | 14.19 (14.10–14.26)  |  18.08 | 69 (69–70)          |  37.0 |     583 |   103 |
| `api-json/playlists`       | 1.15 (1.05–1.41)     |   5.00 | 5 545 (3 816–6 291) |   3.4 |     586 |   110 |
| `api-json/history`         | 28.73 (26.05–28.77)  |  81.56 | 241 (232–258)       |  12.0 |     587 |    95 |
| `api-json/subscriptions`   | 7.93 (7.56–7.96)     |  25.65 | 843 (815–876)       |  36.3 |     589 |   102 |
| `api-json/auth-feed`       | 73.21 (63.95–79.44)  | 163.54 | 99 (91–107)         |   7.1 |     590 |    95 |
| `api-json/feed`            | 144.30 (111.2–155.0) | 293.53 | 53 (48–68)          |   1.9 |     589 |    67 |
| `media/ceiling-8mib`       | 16.88 (13.74–17.53)  |  56.68 | 377 (301–477)       | 3 016 |       – |     – |
| `media/proxy-8mib`         | 36.46 (36.28–36.62)  |  53.44 | 215 (213–216)       | 1 716 |     755 |   111 |
| `media/videoplayback-8mib` | 37.12 (36.63–37.76)  | 139.26 | 187 (182–208)       | 1 496 |     757 |   102 |
| `media/proxy-ttfb`         | 0.30 (0.30–0.66)     |   0.91 | 2 926 (1 139–3 005) | 182.9 |     759 |    72 |
| `images/vi`                | 0.93 (0.91–0.93)     |   3.20 | 7 941 (7 647–8 042) | 314.1 |     761 |   134 |
| `images/transform-cold`    | 15.41 (15.09–15.96)  |  22.98 | 253 (237–258)       |   0.7 |     847 |   421 |
| `images/transform-warm`    | 0.77 (0.77–0.78)     |   3.06 | 9 537 (9 357–9 908) |  26.1 |     861 |   147 |
| `maintenance/history-page` | 11.25 (10.43–12.54)  |  31.61 | 128 (96–146)        |  38.2 |     945 |   103 |

Time to first byte, media (p50): proxy 28.4 ms and videoplayback 29.1 ms at 8 streams (mostly
queueing; the mock alone shows 13.6 ms), 0.30 ms for one 64 KiB range at a time.

Maintenance (`maintenance/history-page`, median and range over 3 runs):

- `cache-prune` took 1 003 ms (924–3 023) and `db-maintenance` 1 081 ms (996–1 107); no job failed.
- The 7–8 history requests that overlapped a job: max latency 1 121 ms (1 097–3 022), so a request
  waits for a whole job (audit 22). Requests outside the jobs: p99 30.9 ms, max 40.8 ms.

Reading it:

- Every TS case except `images/transform-cold` sits near 100% CPU: one Bun thread is the bottleneck.
  `transform-cold` uses about 4 cores through sharp's thread pool.
- `media/ceiling-8mib` (the mock without the server, 96% mock CPU) is well above the stack's media
  throughput, and the client used about 22% of a core per process in the media cases, so neither
  limits those numbers.
- RSS grows over the run (391 → 945 MiB) because one server process serves every case in order; the
  per-case peak includes what earlier cases left behind.
- Offline, `pages/watch` and `api-json/feed` make upstream calls (youtubei.js) that get the mock's
  404s; `mockOther` in the JSON counts them (`/youtubei/vN/player`, `next`, `browse`, `config`,
  `sw.js_data`, Return YouTube Dislike). They measure the server's error path, not a real video page
  or a refreshed feed.
- The widest ranges (`pages/home`, `api-json/playlists`, `media/ceiling-8mib`, `media/proxy-ttfb`,
  maintenance's first run) are run-to-run noise from the shared machine.

## `m1c-*`: the engine's pass-through cost (M1.c)

Pages and JSON APIs only, 3 runs each, Apple M1, on ports 18500+ (`BENCH_PORT_BASE=18500`) while
other agents compiled on the machine (load 2–4 unless noted). Read them as A/B pairs taken back to
back, not as absolute numbers.

- `m1c-ts.json`, then `m1c-engine-tcp.md` (the engine as on `rust-experiment`, Bun on loopback TCP)
  and `m1c-engine-unix.md` (Bun on a Unix socket): the socket made pages 2–3× slower behind Bun's
  `node:http` (`pages/watch` p50 2.17 → 5.78 ms, CPU per request 2.43 → 6.71 ms). Rejected.
- `m1c-ab-base-b.json` (the engine at `d2f5b6a`) against `m1c-ab-new-b.md` (with the in-flight gauge
  off the registry lock and the child's URI built from parts): p50 equal in every case, CPU per
  request 0–4% lower, all within run-to-run ranges. Not kept. An earlier round of the same pair ran
  into a load spike (8+) and was discarded.
- Against `m0-ts.json`, the engine still adds +0.13–0.18 ms p50 per page (+9%) at this load: the cost
  of the loopback hop through hyper's client and Bun's `node:http`, as at M0.
