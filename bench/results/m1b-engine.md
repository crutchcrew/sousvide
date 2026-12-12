## m0-ts (ts) → m1b-engine (engine)

- a: 5fea85b017+dirty on rust-experiment, 2026-12-12T02:17:48.779Z, Apple M1, load 4.17 4.24 3.9
- b: a627db9506+dirty on ak/rust-image-routes, 2026-12-12T03:22:06.324Z, Apple M1, load 6.56 6.57 6.12
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric       |                 a |                   b |          Δ |
| ------------------------ | ------------ | ----------------: | ------------------: | ---------: |
| pages/home               | (only in a)  |                   |                     |            |
| pages/watch              | (only in a)  |                   |                     |            |
| pages/history            | (only in a)  |                   |                     |            |
| pages/latest             | (only in a)  |                   |                     |            |
| api-json/playlists       | (only in a)  |                   |                     |            |
| api-json/history         | (only in a)  |                   |                     |            |
| api-json/subscriptions   | (only in a)  |                   |                     |            |
| api-json/auth-feed       | (only in a)  |                   |                     |            |
| api-json/feed            | (only in a)  |                   |                     |            |
| media/ceiling-8mib       | (only in a)  |                   |                     |            |
| media/proxy-8mib         | (only in a)  |                   |                     |            |
| media/videoplayback-8mib | (only in a)  |                   |                     |            |
| media/proxy-ttfb         | (only in a)  |                   |                     |            |
| images/vi                | p50 ms       |  0.90 (0.89–0.91) |    0.27 (0.26–0.29) |  -70.0% ✅ |
| images/vi                | p90 ms       |  1.11 (1.07–1.12) |    0.43 (0.40–0.47) |  -61.3% ✅ |
| images/vi                | p99 ms       |  3.03 (3.03–3.04) |    0.75 (0.71–0.81) |  -75.2% ✅ |
| images/vi                | req/s        |  8271 (8165–8383) | 26878 (25299–28171) | +225.0% ✅ |
| images/vi                | MiB/s        |     358 (354–363) |    1135 (1070–1189) | +216.7% ✅ |
| images/vi                | RSS peak MiB |     749 (749–749) |       299 (298–299) |  -60.1% ✅ |
| images/vi                | CPU ms/req   |  0.17 (0.16–0.17) |    0.08 (0.07–0.08) |  -52.9% ✅ |
| images/transform-cold    | p50 ms       |  15.2 (15.2–15.3) |    13.1 (12.7–13.2) |  -13.6% ✅ |
| images/transform-cold    | p90 ms       |  16.8 (16.7–16.9) |    15.2 (13.3–15.3) |   -9.5% ✅ |
| images/transform-cold    | p99 ms       |  18.9 (18.8–19.6) |    18.5 (15.0–21.9) |    -2.3% ~ |
| images/transform-cold    | req/s        |     259 (257–260) |       296 (292–313) |  +14.1% ✅ |
| images/transform-cold    | RSS peak MiB |     834 (833–834) |       327 (327–328) |  -60.8% ✅ |
| images/transform-cold    | CPU ms/req   |  16.7 (16.6–16.7) |    16.5 (16.4–16.7) |    -1.1% ~ |
| images/transform-warm    | p50 ms       |  0.75 (0.75–0.76) |    0.20 (0.19–0.20) |  -73.3% ✅ |
| images/transform-warm    | p90 ms       |  1.08 (1.07–1.10) |    0.28 (0.27–0.29) |  -74.1% ✅ |
| images/transform-warm    | p99 ms       |  2.69 (2.67–2.69) |    0.42 (0.40–0.47) |  -84.4% ✅ |
| images/transform-warm    | req/s        | 9976 (9943–10063) | 38197 (37356–38971) | +282.9% ✅ |
| images/transform-warm    | RSS peak MiB |               848 |       348 (348–348) |  -58.9% ✅ |
| images/transform-warm    | CPU ms/req   |  0.15 (0.14–0.15) |                0.09 |  -40.0% ✅ |
| maintenance/history-page | (only in a)  |                   |                     |            |
