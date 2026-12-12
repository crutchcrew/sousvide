## m3c-ts (ts) → m3c-engine (engine)

- a: a7ba9dba10+dirty on ak/port-subscriptions-api, 2026-12-12T07:12:03.526Z, Apple M1, load 4.33 5.03 4.38
- b: a7ba9dba10+dirty on ak/port-subscriptions-api, 2026-12-12T07:13:55.466Z, Apple M1, load 2.92 4.24 4.14
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                a |                   b |          Δ |
| ----------------------------- | ------------ | ---------------: | ------------------: | ---------: |
| api-areas/hidden-read         | p50 ms       | 3.29 (3.26–3.33) |    0.58 (0.56–0.59) |  -82.4% ✅ |
| api-areas/hidden-read         | p90 ms       | 6.28 (6.27–6.40) |    1.04 (0.99–1.06) |  -83.4% ✅ |
| api-areas/hidden-read         | p99 ms       | 9.36 (8.47–9.51) |    2.97 (2.29–3.46) |  -68.3% ✅ |
| api-areas/hidden-read         | req/s        | 2082 (2029–2086) | 11363 (11338–12323) | +445.8% ✅ |
| api-areas/hidden-read         | RSS peak MiB |    412 (407–413) |       335 (326–335) |  -18.7% ✅ |
| api-areas/hidden-read         | CPU ms/req   | 0.51 (0.50–0.55) |    0.51 (0.48–0.53) |     0.0% ~ |
| api-areas/hidden-write        | p50 ms       | 0.65 (0.65–0.67) |    0.34 (0.33–0.34) |  -47.7% ✅ |
| api-areas/hidden-write        | p90 ms       | 1.24 (1.24–1.28) |    0.52 (0.51–0.53) |  -58.1% ✅ |
| api-areas/hidden-write        | p99 ms       | 4.65 (4.61–4.65) |    1.82 (1.80–1.84) |  -60.9% ✅ |
| api-areas/hidden-write        | req/s        | 8968 (8764–9013) | 20897 (20781–21415) | +133.0% ✅ |
| api-areas/hidden-write        | RSS peak MiB |    415 (415–416) |       335 (335–335) |  -19.2% ✅ |
| api-areas/hidden-write        | CPU ms/req   |             0.12 |                0.15 |  +25.0% ❌ |
| api-areas/subscriptions-read  | p50 ms       | 39.7 (37.4–41.1) |                3.90 |  -90.2% ✅ |
| api-areas/subscriptions-read  | p90 ms       | 73.4 (72.3–77.4) |    6.51 (6.42–6.61) |  -91.1% ✅ |
| api-areas/subscriptions-read  | p99 ms       | 89.8 (82.4–97.3) |    8.56 (8.39–9.17) |  -90.5% ✅ |
| api-areas/subscriptions-read  | req/s        |    171 (161–186) |    1838 (1808–1845) | +974.6% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB |    462 (461–477) |       338 (338–340) |  -26.7% ✅ |
| api-areas/subscriptions-read  | CPU ms/req   | 5.92 (5.52–6.24) |    3.51 (3.51–3.60) |  -40.7% ✅ |
| api-areas/subscriptions-write | p50 ms       | 0.81 (0.79–0.84) |    0.44 (0.44–0.45) |  -45.7% ✅ |
| api-areas/subscriptions-write | p90 ms       | 1.59 (1.56–1.69) |    0.66 (0.66–0.68) |  -58.5% ✅ |
| api-areas/subscriptions-write | p99 ms       | 21.7 (21.6–22.3) |    18.4 (17.8–19.1) |  -15.1% ✅ |
| api-areas/subscriptions-write | req/s        | 5341 (4902–5347) |    8976 (8783–9025) |  +68.0% ✅ |
| api-areas/subscriptions-write | RSS peak MiB |              471 |       340 (340–340) |  -27.8% ✅ |
| api-areas/subscriptions-write | CPU ms/req   | 0.17 (0.16–0.18) |                0.19 |  +11.8% ❌ |
| api-areas/feed-click          | p50 ms       | 1.05 (1.04–1.08) |    0.53 (0.48–0.61) |  -49.5% ✅ |
| api-areas/feed-click          | p90 ms       | 2.12 (2.09–2.19) |    0.97 (0.74–1.04) |  -54.2% ✅ |
| api-areas/feed-click          | p99 ms       | 14.0 (13.8–14.1) |    12.0 (8.98–12.4) |  -14.6% ✅ |
| api-areas/feed-click          | req/s        | 4710 (4564–4797) |   8701 (8124–10430) |  +84.7% ✅ |
| api-areas/feed-click          | RSS peak MiB |    472 (472–472) |       340 (340–340) |  -27.9% ✅ |
| api-areas/feed-click          | CPU ms/req   | 0.19 (0.19–0.21) |    0.18 (0.17–0.18) |   -5.3% ✅ |
