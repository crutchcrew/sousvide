## m3d-ts (ts) → m3d-engine (engine)

- a: d83ba71c07+dirty on ak/port-account-api, 2026-12-12T07:50:15.226Z, Apple M1, load 6.15 3.75 3.95
- b: d83ba71c07+dirty on ak/port-account-api, 2026-12-12T07:52:00.527Z, Apple M1, load 6.67 4.47 4.19
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                      | metric       |                   a |                      b |          Δ |
| ------------------------- | ------------ | ------------------: | ---------------------: | ---------: |
| api-areas/hidden-read     | p50 ms       |    3.54 (3.51–3.82) |       0.55 (0.55–0.58) |  -84.5% ✅ |
| api-areas/hidden-read     | p90 ms       |    6.66 (6.54–6.97) |       0.99 (0.99–1.07) |  -85.1% ✅ |
| api-areas/hidden-read     | p99 ms       |    8.70 (8.69–9.46) |       2.23 (2.21–3.41) |  -74.4% ✅ |
| api-areas/hidden-read     | req/s        |    1964 (1813–1984) |    12364 (10989–12440) | +529.4% ✅ |
| api-areas/hidden-read     | RSS peak MiB |       426 (423–427) |          375 (375–375) |  -11.9% ✅ |
| api-areas/hidden-read     | CPU ms/req   |    0.55 (0.54–0.66) |       0.46 (0.46–0.51) |  -16.4% ✅ |
| api-areas/hidden-write    | p50 ms       |                0.69 |       0.33 (0.33–0.34) |  -52.2% ✅ |
| api-areas/hidden-write    | p90 ms       |    1.30 (1.29–1.30) |       0.53 (0.52–0.54) |  -59.2% ✅ |
| api-areas/hidden-write    | p99 ms       |    3.97 (3.78–4.04) |       1.86 (1.84–1.87) |  -53.1% ✅ |
| api-areas/hidden-write    | req/s        |    8829 (8779–8844) |    21137 (20797–21254) | +139.4% ✅ |
| api-areas/hidden-write    | RSS peak MiB |                 429 |          312 (312–375) |  -27.3% ✅ |
| api-areas/hidden-write    | CPU ms/req   |                0.13 |                   0.14 |   +7.7% ❌ |
| api-areas/account-read    | p50 ms       |    0.77 (0.76–0.77) |       0.26 (0.25–0.27) |  -66.2% ✅ |
| api-areas/account-read    | p90 ms       |    1.44 (1.43–1.45) |       0.41 (0.38–0.42) |  -71.5% ✅ |
| api-areas/account-read    | p99 ms       |    2.50 (2.49–2.51) |       0.70 (0.70–0.84) |  -72.0% ✅ |
| api-areas/account-read    | req/s        |    8833 (7898–8837) |    27192 (27045–27973) | +207.8% ✅ |
| api-areas/account-read    | RSS peak MiB |       449 (448–517) |          312 (312–313) |  -30.5% ✅ |
| api-areas/account-read    | CPU ms/req   |    0.13 (0.13–0.14) |       0.14 (0.13–0.14) |    +7.7% ~ |
| api-areas/account-write   | p50 ms       |    1.78 (1.49–1.84) |       0.93 (0.93–0.94) |  -47.8% ✅ |
| api-areas/account-write   | p90 ms       |    6.44 (4.37–6.55) |       1.46 (1.43–1.55) |  -77.3% ✅ |
| api-areas/account-write   | p99 ms       |    17.3 (10.8–19.8) |       3.26 (2.93–3.46) |  -81.1% ✅ |
| api-areas/account-write   | req/s        |    2644 (2612–3553) |       7479 (7382–7755) | +182.8% ✅ |
| api-areas/account-write   | RSS peak MiB |                 452 |          363 (362–363) |  -19.8% ✅ |
| api-areas/account-write   | CPU ms/req   |    0.37 (0.32–0.38) |       0.42 (0.41–0.42) |  +13.5% ❌ |
| api-areas/account-refresh | p50 ms       |    0.68 (0.64–0.68) |       0.16 (0.15–0.16) |  -76.5% ✅ |
| api-areas/account-refresh | p90 ms       |    1.34 (1.27–1.44) |       0.24 (0.22–0.26) |  -82.1% ✅ |
| api-areas/account-refresh | p99 ms       |    3.08 (2.94–3.85) |       0.40 (0.38–0.76) |  -87.0% ✅ |
| api-areas/account-refresh | req/s        |    9196 (8478–9697) |    46381 (41134–49691) | +404.4% ✅ |
| api-areas/account-refresh | RSS peak MiB |       452 (452–452) |          363 (355–363) |  -19.8% ✅ |
| api-areas/account-refresh | CPU ms/req   |    0.12 (0.11–0.13) |                   0.05 |  -58.3% ✅ |
| api-areas/account-refresh | non-2xx      | 55188 (50879–58182) | 278305 (246859–298483) | +404.3% ❌ |

### Notes (M3.d, `api:account`)

- Run as `BENCH_PORT_BASE=19100 BENCH_MOCK_PORT=19102 bun bench/run.ts --scenarios api-areas --runs 3`,
  ts then engine back to back, with three other agents building and testing on the same 8-core
  machine: load average 6.15 at the start of the ts run, 6.67 at the start of the engine run and 9.09
  at its end. The hidden cases are M3.a's, rerun alongside.
- `account-write`: every engine PATCH waits for Bun to drop its cached user (`POST /api/engine/invalidate`)
  before it answers, so its CPU per request (both processes) is 13% above Bun's in-process cache
  delete; latency and throughput are still better because the write itself leaves Bun's event loop.
- `account-refresh`: the per-address refresh bucket (60, then 1/s) lets 6–7 requests a run rotate a
  token; the rest are the limit check and its 429, in both stacks. The engine's run is bound by the
  load generator (client CPU 86–101%), so its numbers are a floor. The more 429s on the engine
  side are its higher throughput, not a different answer.
