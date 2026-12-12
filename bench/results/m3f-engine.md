## m3f-ts (ts) → m3f-engine (engine)

- a: d3bdffb3b2+dirty on ak/port-imports-api, 2026-12-12T08:07:37.401Z, Apple M1, load 5.3 5.23 4.91
- b: d3bdffb3b2+dirty on ak/port-imports-api, 2026-12-12T08:09:20.480Z, Apple M1, load 4.03 4.84 4.8
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric       |                 a |                   b |          Δ |
| ------------------------ | ------------ | ----------------: | ------------------: | ---------: |
| api-areas/hidden-read    | p50 ms       |  4.20 (3.71–4.40) |    0.56 (0.55–0.58) |  -86.7% ✅ |
| api-areas/hidden-read    | p90 ms       |  8.75 (7.79–9.80) |    1.00 (1.00–1.03) |  -88.6% ✅ |
| api-areas/hidden-read    | p99 ms       |  16.1 (15.7–17.3) |    3.37 (3.13–3.46) |  -79.1% ✅ |
| api-areas/hidden-read    | req/s        |  1503 (1403–1659) | 11693 (11450–11783) | +677.8% ✅ |
| api-areas/hidden-read    | RSS peak MiB |     416 (410–421) |       307 (298–308) |  -26.1% ✅ |
| api-areas/hidden-read    | CPU ms/req   |  0.70 (0.69–0.71) |    0.53 (0.52–0.53) |  -24.3% ✅ |
| api-areas/hidden-write   | p50 ms       |  0.79 (0.69–0.83) |    0.31 (0.30–0.31) |  -60.8% ✅ |
| api-areas/hidden-write   | p90 ms       |  2.06 (1.33–2.19) |    0.46 (0.45–0.47) |  -77.7% ✅ |
| api-areas/hidden-write   | p99 ms       |  5.62 (4.84–5.63) |    1.83 (1.82–1.91) |  -67.4% ✅ |
| api-areas/hidden-write   | req/s        |  6674 (6421–8330) | 22810 (22688–23281) | +241.8% ✅ |
| api-areas/hidden-write   | RSS peak MiB |     423 (422–423) |       308 (308–308) |  -27.2% ✅ |
| api-areas/hidden-write   | CPU ms/req   |  0.16 (0.13–0.17) |                0.14 |   -12.5% ~ |
| api-areas/imports-status | p50 ms       |  0.62 (0.62–0.64) |    0.24 (0.23–0.24) |  -61.3% ✅ |
| api-areas/imports-status | p90 ms       |  1.20 (1.20–1.22) |                0.33 |  -72.5% ✅ |
| api-areas/imports-status | p99 ms       |  2.27 (2.18–2.31) |    0.83 (0.82–0.96) |  -63.4% ✅ |
| api-areas/imports-status | req/s        | 9887 (8807–10007) | 30867 (30745–30870) | +212.2% ✅ |
| api-areas/imports-status | RSS peak MiB |     423 (423–443) |       308 (308–309) |  -27.2% ✅ |
| api-areas/imports-status | CPU ms/req   |  0.12 (0.12–0.13) |                0.14 |  +16.7% ❌ |
| api-areas/imports        | p50 ms       |  12.4 (12.3–12.8) |    9.13 (8.87–9.29) |  -26.1% ✅ |
| api-areas/imports        | p90 ms       |  18.7 (18.2–20.6) |    21.6 (21.1–21.6) |  +15.2% ❌ |
| api-areas/imports        | p99 ms       |  56.8 (54.7–59.5) |    27.8 (27.1–28.1) |  -51.1% ✅ |
| api-areas/imports        | req/s        |     340 (312–348) |       406 (406–413) |  +19.5% ✅ |
| api-areas/imports        | RSS peak MiB |     502 (482–505) |       426 (413–432) |  -15.1% ✅ |
| api-areas/imports        | CPU ms/req   |  3.15 (3.09–3.53) |    3.12 (3.10–3.22) |    -1.0% ~ |

### The imports (`api-areas/imports` extras)

Median over the 3 runs (min–max). Each import writes to a seeded user of its own; the reads are
`/feed/history` (a Bun page in both stacks) and `/api/imports/status`, 4 connections.

| metric                                                      |                ts |                             engine |     Δ |
| ----------------------------------------------------------- | ----------------: | ---------------------------------: | ----: |
| preview of the Takeout ZIP (0.83 MiB), ms                   |     258 (244–337) |                   62.6 (62.4–62.9) |  −76% |
| Takeout import (`auto?types=history,playlists`), ms         |  2211 (2131–2344) |                     839 (789–1117) |  −62% |
| Takeout rows saved per second (21,600 rows)                 | 9767 (9214–10138) |                25739 (19330–27362) | +164% |
| reads p99 during the Takeout import, ms                     |  92.7 (85.1–95.1) |                   30.0 (29.9–31.3) |  −68% |
| reads p99 during the preview, ms                            |  85.4 (77.1–95.0) |                   22.2 (21.8–26.1) |  −74% |
| 300-channel CSV (`subscriptions`, to the `result` line), ms |  54.9 (43.6–77.9) |                   58.4 (56.9–61.5) | +6% ~ |
| 300-channel OPML (`file`, to the `result` line), ms         |  67.5 (66.8–99.9) |                   39.8 (33.1–47.1) |  −41% |
| longest write-lock hold in the Takeout import, ms           |                 – | 26.0 (13.0–31.5), 104 transactions |       |

The CSV import is mostly the warm-up hand-off: before the `result` line the engine waits for Bun to
start the warm-up (its `import_warmups` row, then a `started` line), one loopback round trip that
Bun's own route doesn't pay. The case's p90 (+15%) is the `/feed/history` page, which the engine
stack passes through to Bun.
