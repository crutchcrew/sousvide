## m3e-ts (ts) → m3e-engine (engine)

- a: 47cd73ffe0+dirty on ak/port-invidious-auth-api, 2026-12-12T08:39:02.109Z, Apple M1, load 3.73 2.75 2.87
- b: 47cd73ffe0+dirty on ak/port-invidious-auth-api, 2026-12-12T08:43:37.676Z, Apple M1, load 2.71 2.63 2.75
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                   a |                      b |           Δ |
| ----------------------------- | ------------ | ------------------: | ---------------------: | ----------: |
| api-areas/hidden-read         | p50 ms       |    3.28 (3.26–3.30) |       0.56 (0.55–0.56) |   -82.9% ✅ |
| api-areas/hidden-read         | p90 ms       |    6.25 (6.22–6.30) |       1.02 (0.97–1.03) |   -83.7% ✅ |
| api-areas/hidden-read         | p99 ms       |    8.28 (8.01–8.32) |       3.29 (3.23–3.64) |   -60.3% ✅ |
| api-areas/hidden-read         | req/s        |    2106 (2082–2130) |    11606 (11518–12098) |  +451.1% ✅ |
| api-areas/hidden-read         | RSS peak MiB |       424 (423–424) |          373 (364–373) |   -12.0% ✅ |
| api-areas/hidden-read         | CPU ms/req   |    0.50 (0.49–0.55) |       0.53 (0.51–0.54) |     +6.0% ~ |
| api-areas/hidden-write        | p50 ms       |    0.65 (0.64–0.66) |                   0.30 |   -53.8% ✅ |
| api-areas/hidden-write        | p90 ms       |    1.24 (1.22–1.25) |                   0.45 |   -63.7% ✅ |
| api-areas/hidden-write        | p99 ms       |    4.30 (4.30–4.59) |       1.90 (1.89–1.90) |   -55.8% ✅ |
| api-areas/hidden-write        | req/s        |    9170 (8925–9236) |    23439 (23339–23562) |  +155.6% ✅ |
| api-areas/hidden-write        | RSS peak MiB |       425 (425–425) |          310 (309–310) |   -27.1% ✅ |
| api-areas/hidden-write        | CPU ms/req   |                0.12 |                   0.14 |   +16.7% ❌ |
| api-areas/subscriptions-read  | p50 ms       |    36.5 (36.4–37.3) |       3.44 (3.31–3.45) |   -90.6% ✅ |
| api-areas/subscriptions-read  | p90 ms       |    70.2 (70.1–71.9) |       5.84 (5.49–5.98) |   -91.7% ✅ |
| api-areas/subscriptions-read  | p99 ms       |    79.9 (79.2–93.3) |       7.03 (7.02–7.07) |   -91.2% ✅ |
| api-areas/subscriptions-read  | req/s        |       192 (170–193) |       2138 (2110–2140) | +1015.1% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB |       438 (434–506) |          313 (312–315) |   -28.6% ✅ |
| api-areas/subscriptions-read  | CPU ms/req   |    5.34 (5.26–5.93) |       3.36 (3.34–3.39) |   -37.1% ✅ |
| api-areas/subscriptions-write | p50 ms       |                0.79 |                   0.33 |   -58.2% ✅ |
| api-areas/subscriptions-write | p90 ms       |    1.52 (1.52–1.53) |       0.51 (0.51–0.52) |   -66.4% ✅ |
| api-areas/subscriptions-write | p99 ms       |    21.2 (21.1–21.2) |       17.4 (16.6–17.7) |   -18.0% ✅ |
| api-areas/subscriptions-write | req/s        |    5574 (5567–5618) |    10462 (10457–10696) |   +87.7% ✅ |
| api-areas/subscriptions-write | RSS peak MiB |                 441 |                    315 |   -28.5% ✅ |
| api-areas/subscriptions-write | CPU ms/req   |                0.16 |                   0.15 |    -6.3% ✅ |
| api-areas/feed-click          | p50 ms       |    1.04 (1.02–1.05) |       0.35 (0.35–0.36) |   -66.3% ✅ |
| api-areas/feed-click          | p90 ms       |    2.06 (2.04–2.09) |       0.58 (0.58–0.59) |   -71.8% ✅ |
| api-areas/feed-click          | p99 ms       |    13.5 (13.4–13.7) |       9.14 (8.72–9.18) |   -32.3% ✅ |
| api-areas/feed-click          | req/s        |    4934 (4913–4999) |    12450 (12391–12531) |  +152.3% ✅ |
| api-areas/feed-click          | RSS peak MiB |       442 (442–442) |          316 (315–316) |   -28.5% ✅ |
| api-areas/feed-click          | CPU ms/req   |    0.19 (0.19–0.20) |                   0.13 |   -31.6% ✅ |
| api-areas/library-read        | p50 ms       |    14.5 (14.5–14.6) |       2.50 (2.38–2.55) |   -82.7% ✅ |
| api-areas/library-read        | p90 ms       |    27.2 (27.1–27.4) |       4.95 (4.78–5.04) |   -81.8% ✅ |
| api-areas/library-read        | p99 ms       |    31.0 (30.5–31.2) |       13.2 (13.2–13.2) |   -57.3% ✅ |
| api-areas/library-read        | req/s        |       490 (487–494) |       2428 (2399–2497) |  +395.8% ✅ |
| api-areas/library-read        | RSS peak MiB |       456 (452–457) |          318 (318–318) |   -30.3% ✅ |
| api-areas/library-read        | CPU ms/req   |    2.12 (2.11–2.14) |       2.49 (2.41–2.53) |   +17.5% ❌ |
| api-areas/library-write       | p50 ms       |    1.25 (1.24–1.26) |       0.40 (0.40–0.41) |   -68.0% ✅ |
| api-areas/library-write       | p90 ms       |    2.46 (2.45–2.49) |       0.62 (0.61–0.64) |   -74.8% ✅ |
| api-areas/library-write       | p99 ms       |    5.67 (5.55–5.67) |       2.16 (2.14–2.16) |   -61.9% ✅ |
| api-areas/library-write       | req/s        |    4997 (4945–5025) |    17528 (17092–17562) |  +250.8% ✅ |
| api-areas/library-write       | RSS peak MiB |       461 (460–461) |          318 (318–318) |   -30.9% ✅ |
| api-areas/library-write       | CPU ms/req   |    0.21 (0.21–0.22) |       0.16 (0.16–0.17) |   -23.8% ✅ |
| api-areas/library-progress    | p50 ms       |    1.24 (1.24–1.25) |                   0.36 |   -71.0% ✅ |
| api-areas/library-progress    | p90 ms       |    2.43 (2.43–2.46) |                   0.52 |   -78.6% ✅ |
| api-areas/library-progress    | p99 ms       |    3.47 (3.43–3.52) |       1.38 (1.36–1.41) |   -60.2% ✅ |
| api-areas/library-progress    | req/s        |    5427 (5422–5489) |    20232 (20225–20300) |  +272.8% ✅ |
| api-areas/library-progress    | RSS peak MiB |                 472 |                    328 |   -30.5% ✅ |
| api-areas/library-progress    | CPU ms/req   |    0.20 (0.20–0.21) |                   0.20 |      0.0% ~ |
| api-areas/account-read        | p50 ms       |    0.71 (0.71–0.72) |                   0.25 |   -64.8% ✅ |
| api-areas/account-read        | p90 ms       |    1.35 (1.35–1.38) |                   0.37 |   -72.6% ✅ |
| api-areas/account-read        | p99 ms       |    2.32 (2.31–2.37) |                   0.53 |   -77.2% ✅ |
| api-areas/account-read        | req/s        |    9644 (9428–9647) |    29946 (29658–30022) |  +210.5% ✅ |
| api-areas/account-read        | RSS peak MiB |       490 (490–490) |          329 (329–329) |   -32.8% ✅ |
| api-areas/account-read        | CPU ms/req   |    0.11 (0.11–0.12) |       0.14 (0.14–0.15) |   +27.3% ❌ |
| api-areas/account-write       | p50 ms       |    0.99 (0.98–0.99) |       0.78 (0.77–0.79) |   -21.2% ✅ |
| api-areas/account-write       | p90 ms       |    1.90 (1.89–1.90) |       1.00 (0.98–1.02) |   -47.4% ✅ |
| api-areas/account-write       | p99 ms       |                3.57 |       2.14 (2.13–2.19) |   -40.1% ✅ |
| api-areas/account-write       | req/s        |    6674 (6654–6684) |     10000 (9825–10116) |   +49.8% ✅ |
| api-areas/account-write       | RSS peak MiB |       496 (493–496) |          353 (353–353) |   -28.9% ✅ |
| api-areas/account-write       | CPU ms/req   |                0.17 |       0.33 (0.33–0.34) |   +94.1% ❌ |
| api-areas/account-refresh     | p50 ms       |    0.52 (0.52–0.53) |                   0.14 |   -73.1% ✅ |
| api-areas/account-refresh     | p90 ms       |    1.00 (0.98–1.00) |                   0.21 |   -79.0% ✅ |
| api-areas/account-refresh     | p99 ms       |    1.77 (1.73–1.90) |                   0.29 |   -83.6% ✅ |
| api-areas/account-refresh     | req/s        | 12956 (12913–13154) |    52528 (52421–52760) |  +305.4% ✅ |
| api-areas/account-refresh     | RSS peak MiB |                 497 |                    353 |   -29.0% ✅ |
| api-areas/account-refresh     | CPU ms/req   |    0.09 (0.08–0.09) |                   0.05 |   -44.4% ✅ |
| api-areas/account-refresh     | non-2xx      | 77733 (77484–78932) | 315167 (314524–316562) |  +305.4% ❌ |
| api-areas/invidious-read      | p50 ms       |    20.5 (20.4–20.9) |       5.31 (5.30–5.32) |   -74.1% ✅ |
| api-areas/invidious-read      | p90 ms       |    40.3 (40.1–40.3) |       10.2 (10.1–10.5) |   -74.6% ✅ |
| api-areas/invidious-read      | p99 ms       |    57.7 (57.4–58.0) |       14.5 (14.4–14.9) |   -74.9% ✅ |
| api-areas/invidious-read      | req/s        |       320 (318–320) |       1868 (1804–1868) |  +484.8% ✅ |
| api-areas/invidious-read      | RSS peak MiB |       516 (510–518) |          357 (356–357) |   -31.0% ✅ |
| api-areas/invidious-read      | CPU ms/req   |    3.35 (3.34–3.37) |       3.89 (3.88–3.93) |   +16.1% ❌ |
| api-areas/invidious-write     | p50 ms       |    1.73 (1.70–1.76) |       0.50 (0.50–0.51) |   -71.1% ✅ |
| api-areas/invidious-write     | p90 ms       |    3.42 (3.39–3.49) |       0.77 (0.76–0.78) |   -77.5% ✅ |
| api-areas/invidious-write     | p99 ms       |    6.71 (6.67–7.07) |       2.72 (2.71–2.72) |   -59.5% ✅ |
| api-areas/invidious-write     | req/s        |    3725 (3618–3765) |    13388 (13174–13435) |  +259.4% ✅ |
| api-areas/invidious-write     | RSS peak MiB |       522 (519–533) |          357 (356–357) |   -31.7% ✅ |
| api-areas/invidious-write     | CPU ms/req   |    0.28 (0.28–0.30) |                   0.24 |   -14.3% ✅ |
