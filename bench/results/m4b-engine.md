## m3-ts (ts) → m4b-engine (engine)

- a: 4195fb205e+dirty on rust-experiment, 2026-12-12T08:58:28.706Z, Apple M1, load 5.14 4.43 3.87
- b: b0ea38932b+dirty on ak/m4-limits, 2026-12-12T17:08:07.328Z, Apple M1, load 3.41 7.06 7.49
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                   a |                      b |          Δ |
| ----------------------------- | ------------ | ------------------: | ---------------------: | ---------: |
| pages/home                    | (only in a)  |                     |                        |            |
| pages/watch                   | (only in a)  |                     |                        |            |
| pages/history                 | (only in a)  |                     |                        |            |
| pages/latest                  | (only in a)  |                     |                        |            |
| api-json/playlists            | (only in a)  |                     |                        |            |
| api-json/history              | (only in a)  |                     |                        |            |
| api-json/subscriptions        | (only in a)  |                     |                        |            |
| api-json/auth-feed            | (only in a)  |                     |                        |            |
| api-json/feed                 | (only in a)  |                     |                        |            |
| api-areas/hidden-read         | p50 ms       |    3.30 (3.25–3.34) |       0.54 (0.54–0.56) |  -83.6% ✅ |
| api-areas/hidden-read         | p90 ms       |    6.31 (6.22–6.33) |       0.96 (0.95–0.98) |  -84.8% ✅ |
| api-areas/hidden-read         | p99 ms       |    8.06 (7.90–8.33) |       2.13 (2.02–2.26) |  -73.6% ✅ |
| api-areas/hidden-read         | req/s        |    2108 (2055–2158) |    12856 (12280–12912) | +510.0% ✅ |
| api-areas/hidden-read         | RSS peak MiB |       596 (596–596) |          399 (388–399) |  -33.1% ✅ |
| api-areas/hidden-read         | CPU ms/req   |    0.51 (0.48–0.52) |       0.46 (0.45–0.46) |   -9.8% ✅ |
| api-areas/hidden-write        | p50 ms       |    0.66 (0.65–0.66) |       0.34 (0.34–0.35) |  -48.5% ✅ |
| api-areas/hidden-write        | p90 ms       |    1.25 (1.23–1.26) |       0.52 (0.51–0.53) |  -58.4% ✅ |
| api-areas/hidden-write        | p99 ms       |    4.16 (4.14–4.21) |       1.79 (1.79–1.82) |  -57.0% ✅ |
| api-areas/hidden-write        | req/s        |    9086 (9052–9166) |    20864 (20706–21231) | +129.6% ✅ |
| api-areas/hidden-write        | RSS peak MiB |       596 (596–596) |          335 (335–336) |  -43.8% ✅ |
| api-areas/hidden-write        | CPU ms/req   |                0.12 |                   0.15 |  +25.0% ❌ |
| api-areas/subscriptions-read  | p50 ms       |    37.0 (36.4–37.2) |       3.70 (3.59–4.05) |  -90.0% ✅ |
| api-areas/subscriptions-read  | p90 ms       |    72.1 (70.9–72.8) |       6.19 (6.04–6.67) |  -91.4% ✅ |
| api-areas/subscriptions-read  | p99 ms       |    75.1 (74.6–78.0) |       8.95 (8.63–10.4) |  -88.1% ✅ |
| api-areas/subscriptions-read  | req/s        |       190 (189–193) |       1946 (1746–2006) | +923.7% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB |       600 (600–600) |          339 (339–341) |  -43.4% ✅ |
| api-areas/subscriptions-read  | CPU ms/req   |    5.35 (5.30–5.39) |       3.40 (3.34–3.52) |  -36.4% ✅ |
| api-areas/subscriptions-write | p50 ms       |    0.80 (0.79–0.80) |       0.43 (0.42–0.46) |  -46.3% ✅ |
| api-areas/subscriptions-write | p90 ms       |    1.54 (1.51–1.56) |       0.66 (0.65–0.68) |  -57.1% ✅ |
| api-areas/subscriptions-write | p99 ms       |    22.3 (22.1–22.5) |       18.6 (17.8–19.7) |  -16.5% ✅ |
| api-areas/subscriptions-write | req/s        |    5444 (5413–5472) |       9078 (8571–9288) |  +66.8% ✅ |
| api-areas/subscriptions-write | RSS peak MiB |       600 (600–600) |                    342 |  -43.1% ✅ |
| api-areas/subscriptions-write | CPU ms/req   |                0.16 |       0.18 (0.18–0.20) |  +12.5% ❌ |
| api-areas/feed-click          | p50 ms       |    1.08 (1.08–1.10) |       0.48 (0.47–0.48) |  -55.6% ✅ |
| api-areas/feed-click          | p90 ms       |    2.18 (2.15–2.21) |       0.77 (0.73–0.79) |  -64.7% ✅ |
| api-areas/feed-click          | p99 ms       |    13.9 (13.7–14.0) |       9.43 (9.04–9.98) |  -32.1% ✅ |
| api-areas/feed-click          | req/s        |    4615 (4587–4708) |     10067 (9970–10486) | +118.2% ✅ |
| api-areas/feed-click          | RSS peak MiB |                 600 |          342 (342–342) |  -43.0% ✅ |
| api-areas/feed-click          | CPU ms/req   |    0.20 (0.20–0.21) |       0.17 (0.17–0.18) |  -15.0% ✅ |
| api-areas/library-read        | p50 ms       |    14.4 (14.4–14.7) |       2.84 (2.48–2.90) |  -80.3% ✅ |
| api-areas/library-read        | p90 ms       |    27.2 (27.1–27.5) |       5.61 (5.02–6.05) |  -79.4% ✅ |
| api-areas/library-read        | p99 ms       |    30.7 (30.6–31.0) |       14.8 (13.4–14.9) |  -51.8% ✅ |
| api-areas/library-read        | req/s        |       492 (488–493) |       2158 (2103–2402) | +338.4% ✅ |
| api-areas/library-read        | RSS peak MiB |                 600 |          344 (344–345) |  -42.6% ✅ |
| api-areas/library-read        | CPU ms/req   |    2.09 (2.07–2.13) |       2.67 (2.54–2.77) |  +27.8% ❌ |
| api-areas/library-write       | p50 ms       |    1.26 (1.25–1.28) |       0.45 (0.44–0.53) |  -64.3% ✅ |
| api-areas/library-write       | p90 ms       |    2.48 (2.46–2.51) |       0.77 (0.67–0.88) |  -69.0% ✅ |
| api-areas/library-write       | p99 ms       |    5.53 (5.52–5.57) |       2.16 (2.10–2.22) |  -60.9% ✅ |
| api-areas/library-write       | req/s        |    4982 (4869–5038) |    15134 (13408–16270) | +203.8% ✅ |
| api-areas/library-write       | RSS peak MiB |       600 (600–600) |                    345 |  -42.4% ✅ |
| api-areas/library-write       | CPU ms/req   |    0.21 (0.21–0.22) |       0.17 (0.17–0.18) |  -19.0% ✅ |
| api-areas/library-progress    | p50 ms       |                1.25 |       0.50 (0.40–0.52) |  -60.0% ✅ |
| api-areas/library-progress    | p90 ms       |    2.47 (2.46–2.47) |       0.79 (0.66–0.84) |  -68.0% ✅ |
| api-areas/library-progress    | p99 ms       |    3.50 (3.45–3.57) |       1.50 (1.39–1.55) |  -57.1% ✅ |
| api-areas/library-progress    | req/s        |    5403 (5327–5407) |    14541 (13953–17379) | +169.1% ✅ |
| api-areas/library-progress    | RSS peak MiB |                 600 |          366 (365–366) |  -39.0% ✅ |
| api-areas/library-progress    | CPU ms/req   |                0.21 |       0.20 (0.17–0.22) |    -4.8% ~ |
| api-areas/account-read        | p50 ms       |    0.72 (0.72–0.73) |       0.25 (0.25–0.43) |  -65.3% ✅ |
| api-areas/account-read        | p90 ms       |    1.39 (1.38–1.40) |       0.56 (0.50–0.81) |  -59.7% ✅ |
| api-areas/account-read        | p99 ms       |    2.35 (2.32–2.36) |       1.54 (1.47–1.95) |  -34.5% ✅ |
| api-areas/account-read        | req/s        |    9420 (9344–9456) |    23613 (15472–24195) | +150.7% ✅ |
| api-areas/account-read        | RSS peak MiB |                 616 |                    367 |  -40.4% ✅ |
| api-areas/account-read        | CPU ms/req   |                0.12 |       0.10 (0.10–0.16) |   -16.7% ~ |
| api-areas/account-write       | p50 ms       |    1.00 (1.00–1.01) |       1.06 (0.97–1.78) |    +6.0% ~ |
| api-areas/account-write       | p90 ms       |    1.92 (1.91–1.92) |       2.11 (1.78–4.99) |    +9.9% ~ |
| api-areas/account-write       | p99 ms       |    3.65 (3.63–3.66) |       4.40 (3.27–20.3) |   +20.5% ~ |
| api-areas/account-write       | req/s        |    6507 (6465–6562) |       6214 (2833–7098) |    -4.5% ~ |
| api-areas/account-write       | RSS peak MiB |                 616 |          374 (374–374) |  -39.2% ✅ |
| api-areas/account-write       | CPU ms/req   |                0.17 |       0.45 (0.44–0.45) | +164.7% ❌ |
| api-areas/account-refresh     | p50 ms       |    0.53 (0.53–0.54) |       0.24 (0.21–0.24) |  -54.7% ✅ |
| api-areas/account-refresh     | p90 ms       |    1.02 (1.00–1.03) |       0.40 (0.32–0.41) |  -60.8% ✅ |
| api-areas/account-refresh     | p99 ms       |    1.77 (1.56–1.81) |       0.76 (0.67–0.88) |  -57.1% ✅ |
| api-areas/account-refresh     | req/s        | 12771 (12663–12916) |    28909 (28905–33957) | +126.4% ✅ |
| api-areas/account-refresh     | RSS peak MiB |                 616 |                    375 |  -39.1% ✅ |
| api-areas/account-refresh     | CPU ms/req   |    0.09 (0.08–0.09) |       0.09 (0.08–0.09) |     0.0% ~ |
| api-areas/account-refresh     | non-2xx      | 76627 (75976–77499) | 173524 (173430–203746) | +126.5% ❌ |
| api-areas/imports-status      | p50 ms       |    0.67 (0.66–0.67) |       0.31 (0.30–0.31) |  -53.7% ✅ |
| api-areas/imports-status      | p90 ms       |    1.28 (1.27–1.28) |       0.54 (0.53–0.57) |  -57.8% ✅ |
| api-areas/imports-status      | p99 ms       |    2.41 (2.41–2.43) |       1.31 (1.07–1.53) |  -45.6% ✅ |
| api-areas/imports-status      | req/s        |    9432 (9412–9486) |    21900 (21713–22326) | +132.2% ✅ |
| api-areas/imports-status      | RSS peak MiB |       616 (616–616) |                    375 |  -39.1% ✅ |
| api-areas/imports-status      | CPU ms/req   |                0.12 |       0.15 (0.11–0.15) |   +25.0% ~ |
| api-areas/imports             | p50 ms       |    12.3 (12.1–12.4) |       10.4 (9.68–12.5) |   -15.0% ~ |
| api-areas/imports             | p90 ms       |    17.6 (17.2–18.0) |       34.7 (32.7–37.5) |  +97.6% ❌ |
| api-areas/imports             | p99 ms       |    54.9 (51.8–60.4) |       60.1 (55.2–64.3) |    +9.5% ~ |
| api-areas/imports             | req/s        |       353 (343–357) |          253 (246–283) |  -28.4% ❌ |
| api-areas/imports             | RSS peak MiB |       649 (643–661) |          444 (429–447) |  -31.6% ✅ |
| api-areas/imports             | CPU ms/req   |    3.01 (2.99–3.16) |       4.45 (4.22–4.64) |  +47.8% ❌ |
| api-areas/invidious-read      | p50 ms       |    22.0 (21.4–22.1) |       5.55 (5.42–5.90) |  -74.8% ✅ |
| api-areas/invidious-read      | p90 ms       |    42.2 (41.9–42.7) |       13.5 (13.4–13.6) |  -68.0% ✅ |
| api-areas/invidious-read      | p99 ms       |    60.7 (60.6–61.7) |       23.9 (22.9–25.5) |  -60.6% ✅ |
| api-areas/invidious-read      | req/s        |       303 (300–305) |       1402 (1335–1404) | +362.3% ✅ |
| api-areas/invidious-read      | RSS peak MiB |       678 (674–680) |          449 (448–449) |  -33.8% ✅ |
| api-areas/invidious-read      | CPU ms/req   |    3.50 (3.48–3.58) |       4.41 (4.26–4.49) |  +26.0% ❌ |
| api-areas/invidious-write     | p50 ms       |    1.82 (1.77–1.83) |       0.78 (0.77–0.78) |  -57.1% ✅ |
| api-areas/invidious-write     | p90 ms       |    3.59 (3.50–3.61) |       1.23 (1.19–1.35) |  -65.7% ✅ |
| api-areas/invidious-write     | p99 ms       |    6.73 (6.56–6.76) |       3.28 (3.02–3.35) |  -51.3% ✅ |
| api-areas/invidious-write     | req/s        |    3588 (3524–3639) |       8780 (8587–9114) | +144.7% ✅ |
| api-areas/invidious-write     | RSS peak MiB |       692 (680–704) |          447 (447–447) |  -35.3% ✅ |
| api-areas/invidious-write     | CPU ms/req   |    0.29 (0.29–0.30) |                   0.33 |  +13.8% ❌ |
| media/ceiling-8mib            | (only in a)  |                     |                        |            |
| media/proxy-8mib              | (only in a)  |                     |                        |            |
| media/videoplayback-8mib      | (only in a)  |                     |                        |            |
| media/proxy-ttfb              | (only in a)  |                     |                        |            |
| images/vi                     | (only in a)  |                     |                        |            |
| images/transform-cold         | (only in a)  |                     |                        |            |
| images/transform-warm         | (only in a)  |                     |                        |            |
| maintenance/history-page      | (only in a)  |                     |                        |            |
