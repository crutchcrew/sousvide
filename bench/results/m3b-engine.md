## m3b-ts (ts) → m3b-engine (engine)

- a: 249d3fabde+dirty on ak/port-library-api, 2026-12-12T07:29:26.243Z, Apple M1, load 2.81 4.76 4.64
- b: 249d3fabde+dirty on ak/port-library-api, 2026-12-12T07:31:12.619Z, Apple M1, load 2.68 4.06 4.38
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                       | metric       |                a |                   b |          Δ |
| -------------------------- | ------------ | ---------------: | ------------------: | ---------: |
| api-areas/hidden-read      | p50 ms       | 3.30 (3.29–3.33) |    0.56 (0.55–0.57) |  -83.0% ✅ |
| api-areas/hidden-read      | p90 ms       | 6.36 (6.31–6.46) |    1.01 (0.99–1.03) |  -84.1% ✅ |
| api-areas/hidden-read      | p99 ms       | 9.45 (8.76–10.6) |    3.57 (3.35–3.73) |  -62.2% ✅ |
| api-areas/hidden-read      | req/s        | 2026 (2014–2062) | 11581 (11402–11835) | +471.8% ✅ |
| api-areas/hidden-read      | RSS peak MiB |    407 (387–408) |       314 (314–314) |  -22.8% ✅ |
| api-areas/hidden-read      | CPU ms/req   | 0.51 (0.50–0.56) |                0.53 |    +3.9% ~ |
| api-areas/hidden-write     | p50 ms       | 0.65 (0.64–0.66) |                0.30 |  -53.8% ✅ |
| api-areas/hidden-write     | p90 ms       | 1.24 (1.22–1.25) |    0.45 (0.45–0.46) |  -63.7% ✅ |
| api-areas/hidden-write     | p99 ms       | 4.48 (4.41–4.51) |    1.88 (1.88–1.90) |  -58.0% ✅ |
| api-areas/hidden-write     | req/s        | 9021 (8944–9196) | 23303 (23225–23497) | +158.3% ✅ |
| api-areas/hidden-write     | RSS peak MiB |    411 (411–411) |                 315 |  -23.4% ✅ |
| api-areas/hidden-write     | CPU ms/req   |             0.12 |                0.14 |  +16.7% ❌ |
| api-areas/library-read     | p50 ms       | 14.6 (14.6–14.7) |    2.46 (2.39–2.60) |  -83.2% ✅ |
| api-areas/library-read     | p90 ms       | 27.6 (27.5–27.6) |    4.93 (4.82–5.30) |  -82.1% ✅ |
| api-areas/library-read     | p99 ms       | 34.3 (31.6–34.8) |    12.1 (11.7–12.8) |  -64.7% ✅ |
| api-areas/library-read     | req/s        |    473 (433–481) |    2462 (2412–2543) | +420.4% ✅ |
| api-areas/library-read     | RSS peak MiB |    440 (438–451) |       316 (316–321) |  -28.1% ✅ |
| api-areas/library-read     | CPU ms/req   | 2.17 (2.15–2.34) |    2.49 (2.36–2.51) |  +14.7% ❌ |
| api-areas/library-write    | p50 ms       | 1.21 (1.20–1.22) |    0.40 (0.40–0.41) |  -66.9% ✅ |
| api-areas/library-write    | p90 ms       | 2.40 (2.39–2.43) |    0.61 (0.61–0.64) |  -74.6% ✅ |
| api-areas/library-write    | p99 ms       | 6.10 (6.01–6.38) |    2.13 (2.13–2.14) |  -65.1% ✅ |
| api-areas/library-write    | req/s        | 5034 (4955–5135) | 17734 (17029–17763) | +252.3% ✅ |
| api-areas/library-write    | RSS peak MiB |    445 (444–445) |       322 (322–322) |  -27.6% ✅ |
| api-areas/library-write    | CPU ms/req   | 0.21 (0.20–0.22) |    0.16 (0.16–0.17) |  -23.8% ✅ |
| api-areas/library-progress | p50 ms       | 1.24 (1.23–1.27) |                0.82 |  -33.9% ✅ |
| api-areas/library-progress | p90 ms       | 2.44 (2.43–2.49) |                1.08 |  -55.7% ✅ |
| api-areas/library-progress | p99 ms       | 4.48 (4.46–4.77) |    2.35 (2.35–2.38) |  -47.5% ✅ |
| api-areas/library-progress | req/s        | 5335 (5148–5375) |    9659 (9625–9747) |  +81.0% ✅ |
| api-areas/library-progress | RSS peak MiB |    449 (449–450) |       369 (369–369) |  -17.9% ✅ |
| api-areas/library-progress | CPU ms/req   | 0.21 (0.20–0.22) |    0.28 (0.28–0.29) |  +33.3% ❌ |

### Notes (M3.b, `api:library`)

- Run with `BENCH_PORT_BASE=18900 BENCH_MOCK_PORT=18940 bun bench/run.ts --scenarios api-areas --runs 3`,
  `ts` then `engine --compare`, back to back on the shared 8-core machine; load averages above. Every
  request of every run answered 2xx (no 429: the heartbeat rotates over 9,999 users).
- The cases mark the written videos' `video_details` fresh, so Bun skips its YouTube refresh before a
  library write, as it does for any video fetched in the last six hours.
- CPU per request is higher on `library-read` (+15%: the engine's worker threads, and 100 signed
  thumbnail URLs per page) and `library-progress` (+33%): every heartbeat spends the `progress`
  bucket, which stays Bun's until `api:invidious-auth` (M3.e) moves too, so the engine asks Bun over
  the loopback (`POST /api/engine/limits`) once per request. Latency and throughput still improve.
- A first pair of runs under heavier load (load average up to 11.4, other agents building) had the
  engine's heartbeat at 6893 → 3264 req/s across its three runs, with no non-2xx; this rerun, at load
  2.7, replaces it.
