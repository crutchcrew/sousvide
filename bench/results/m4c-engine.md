## m3-review-engine (engine) → m4c-engine (engine)

- a: 52a2bd3447+dirty on rust-experiment, 2026-12-12T11:02:28.911Z, Apple M1, load 3.25 3.24 3.84
- b: d42060e417 on ak/m4-api-parity, 2026-12-12T17:00:05.276Z, Apple M1, load 6.58 7.65 7.37
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                   a |                   b |          Δ |
| ----------------------------- | ------------ | ------------------: | ------------------: | ---------: |
| api-areas/hidden-read         | p50 ms       |    0.56 (0.56–0.57) |    0.56 (0.54–0.57) |     0.0% ~ |
| api-areas/hidden-read         | p90 ms       |    1.02 (1.00–1.03) |    0.89 (0.86–0.94) |  -12.7% ✅ |
| api-areas/hidden-read         | p99 ms       |    3.23 (2.99–3.39) |    2.34 (2.20–2.47) |  -27.6% ✅ |
| api-areas/hidden-read         | req/s        | 11811 (11509–11811) | 12757 (12260–12951) |   +8.0% ✅ |
| api-areas/hidden-read         | RSS peak MiB |       374 (373–374) |       371 (370–371) |   -0.8% ✅ |
| api-areas/hidden-read         | CPU ms/req   |    0.53 (0.52–0.53) |    0.43 (0.42–0.45) |  -18.9% ✅ |
| api-areas/hidden-write        | p50 ms       |                0.30 |    0.34 (0.34–0.35) |  +13.3% ❌ |
| api-areas/hidden-write        | p90 ms       |    0.46 (0.45–0.47) |    0.52 (0.52–0.54) |  +13.0% ❌ |
| api-areas/hidden-write        | p99 ms       |    1.90 (1.89–1.92) |    1.81 (1.79–1.81) |   -4.7% ✅ |
| api-areas/hidden-write        | req/s        | 23158 (22808–23440) | 20943 (20439–20990) |   -9.6% ❌ |
| api-areas/hidden-write        | RSS peak MiB |       310 (310–310) |                 307 |   -0.9% ✅ |
| api-areas/hidden-write        | CPU ms/req   |                0.14 |                0.15 |   +7.1% ❌ |
| api-areas/subscriptions-read  | p50 ms       |    3.43 (3.41–3.58) |    2.74 (2.64–2.76) |  -20.1% ✅ |
| api-areas/subscriptions-read  | p90 ms       |    5.58 (5.44–6.13) |    4.30 (4.10–4.43) |  -22.9% ✅ |
| api-areas/subscriptions-read  | p99 ms       |    6.93 (6.93–8.60) |    6.57 (6.21–7.16) |    -5.2% ~ |
| api-areas/subscriptions-read  | req/s        |    2143 (1997–2144) |    2664 (2605–2776) |  +24.3% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB |       314 (313–316) |       310 (310–314) |    -1.1% ~ |
| api-areas/subscriptions-read  | CPU ms/req   |    3.33 (3.32–3.43) |    2.05 (2.00–2.08) |  -38.4% ✅ |
| api-areas/subscriptions-write | p50 ms       |    0.33 (0.33–0.34) |    0.51 (0.51–0.52) |  +54.5% ❌ |
| api-areas/subscriptions-write | p90 ms       |    0.51 (0.51–0.54) |    0.77 (0.77–0.80) |  +51.0% ❌ |
| api-areas/subscriptions-write | p99 ms       |    18.0 (16.3–18.1) |    19.8 (18.6–19.8) |   +9.5% ❌ |
| api-areas/subscriptions-write | req/s        |  10352 (9992–10795) |    8099 (7984–8270) |  -21.8% ❌ |
| api-areas/subscriptions-write | RSS peak MiB |       316 (316–316) |                 314 |   -0.6% ✅ |
| api-areas/subscriptions-write | CPU ms/req   |    0.15 (0.15–0.16) |    0.20 (0.20–0.21) |  +33.3% ❌ |
| api-areas/feed-click          | p50 ms       |    0.35 (0.35–0.36) |    0.53 (0.45–0.55) |  +51.4% ❌ |
| api-areas/feed-click          | p90 ms       |    0.58 (0.58–0.60) |    1.05 (0.97–1.07) |  +81.0% ❌ |
| api-areas/feed-click          | p99 ms       |    8.98 (8.48–9.52) |    12.3 (12.3–12.7) |  +37.5% ❌ |
| api-areas/feed-click          | req/s        | 12386 (12030–12397) |    8222 (8159–8700) |  -33.6% ❌ |
| api-areas/feed-click          | RSS peak MiB |       316 (316–316) |       314 (314–314) |   -0.6% ✅ |
| api-areas/feed-click          | CPU ms/req   |                0.13 |    0.16 (0.15–0.16) |  +23.1% ❌ |
| api-areas/library-read        | p50 ms       |    2.40 (2.39–2.43) |    3.35 (3.31–3.40) |  +39.6% ❌ |
| api-areas/library-read        | p90 ms       |    4.80 (4.73–4.86) |    7.30 (7.04–7.46) |  +52.1% ❌ |
| api-areas/library-read        | p99 ms       |    13.2 (13.1–13.3) |    16.4 (16.4–16.8) |  +25.0% ❌ |
| api-areas/library-read        | req/s        |    2487 (2462–2506) |    1856 (1816–1863) |  -25.4% ❌ |
| api-areas/library-read        | RSS peak MiB |       318 (318–318) |       318 (318–318) |   -0.1% ✅ |
| api-areas/library-read        | CPU ms/req   |    2.42 (2.40–2.44) |    2.95 (2.78–3.00) |  +21.9% ❌ |
| api-areas/library-write       | p50 ms       |    0.42 (0.40–0.42) |    0.59 (0.58–0.60) |  +40.5% ❌ |
| api-areas/library-write       | p90 ms       |    0.65 (0.61–0.67) |    0.90 (0.89–0.95) |  +38.5% ❌ |
| api-areas/library-write       | p99 ms       |    2.14 (2.13–2.14) |    2.33 (2.20–2.34) |   +8.9% ❌ |
| api-areas/library-write       | req/s        | 16898 (16745–17627) | 12284 (12058–12692) |  -27.3% ❌ |
| api-areas/library-write       | RSS peak MiB |                 319 |       318 (318–318) |   -0.3% ✅ |
| api-areas/library-write       | CPU ms/req   |    0.16 (0.15–0.16) |                0.20 |  +25.0% ❌ |
| api-areas/library-progress    | p50 ms       |    0.81 (0.81–0.82) |    0.96 (0.92–0.96) |  +18.5% ❌ |
| api-areas/library-progress    | p90 ms       |    1.07 (1.07–1.10) |    1.40 (1.30–1.42) |  +30.8% ❌ |
| api-areas/library-progress    | p99 ms       |    2.18 (2.16–2.27) |    2.76 (2.58–2.86) |  +26.6% ❌ |
| api-areas/library-progress    | req/s        |    9932 (9718–9940) |    7823 (7808–8359) |  -21.2% ❌ |
| api-areas/library-progress    | RSS peak MiB |       375 (375–376) |       372 (372–372) |   -1.0% ✅ |
| api-areas/library-progress    | CPU ms/req   |    0.28 (0.28–0.29) |    0.35 (0.34–0.36) |  +25.0% ❌ |
| api-areas/account-read        | p50 ms       |                0.25 |                0.27 |   +8.0% ❌ |
| api-areas/account-read        | p90 ms       |    0.36 (0.36–0.37) |    0.41 (0.40–0.44) |  +13.9% ❌ |
| api-areas/account-read        | p99 ms       |    0.52 (0.52–0.53) |    0.63 (0.62–0.79) |  +21.2% ❌ |
| api-areas/account-read        | req/s        | 30053 (29588–30133) | 27685 (26606–27989) |   -7.9% ❌ |
| api-areas/account-read        | RSS peak MiB |                 377 |                 373 |   -1.1% ✅ |
| api-areas/account-read        | CPU ms/req   |    0.14 (0.14–0.15) |                0.13 |   -7.1% ✅ |
| api-areas/account-write       | p50 ms       |    0.79 (0.78–0.80) |    0.93 (0.92–0.93) |  +17.7% ❌ |
| api-areas/account-write       | p90 ms       |    1.03 (1.00–1.04) |    1.35 (1.32–1.47) |  +31.1% ❌ |
| api-areas/account-write       | p99 ms       |    2.19 (2.18–2.25) |    2.68 (2.68–3.14) |  +22.4% ❌ |
| api-areas/account-write       | req/s        |    9790 (9678–9965) |    7975 (7569–8054) |  -18.5% ❌ |
| api-areas/account-write       | RSS peak MiB |       382 (382–382) |       378 (378–378) |   -1.1% ✅ |
| api-areas/account-write       | CPU ms/req   |    0.34 (0.33–0.36) |    0.41 (0.41–0.42) |  +20.6% ❌ |
| api-areas/account-refresh     | p50 ms       |    0.64 (0.63–0.64) |    0.87 (0.69–0.91) |  +35.9% ❌ |
| api-areas/account-refresh     | p90 ms       |    1.16 (1.13–1.16) |    1.42 (1.20–1.56) |  +22.4% ❌ |
| api-areas/account-refresh     | p99 ms       |    2.06 (1.98–2.06) |    2.89 (2.51–3.81) |  +40.3% ❌ |
| api-areas/account-refresh     | req/s        | 10232 (10208–10438) |    8188 (7650–9522) |  -20.0% ❌ |
| api-areas/account-refresh     | RSS peak MiB |       383 (383–383) |                 379 |   -1.1% ✅ |
| api-areas/account-refresh     | CPU ms/req   |                0.19 |    0.24 (0.20–0.25) |  +26.3% ❌ |
| api-areas/account-refresh     | non-2xx      | 61396 (61248–62626) | 49129 (45901–57132) |  -20.0% ✅ |
| api-areas/imports-status      | p50 ms       |                0.24 |    0.25 (0.25–0.26) |   +4.2% ❌ |
| api-areas/imports-status      | p90 ms       |                0.33 |    0.36 (0.36–0.37) |   +9.1% ❌ |
| api-areas/imports-status      | p99 ms       |    0.90 (0.87–0.90) |    0.84 (0.84–0.87) |    -6.7% ~ |
| api-areas/imports-status      | req/s        | 30368 (30247–30472) | 28607 (28419–29073) |   -5.8% ❌ |
| api-areas/imports-status      | RSS peak MiB |                 383 |                 379 |   -1.1% ✅ |
| api-areas/imports-status      | CPU ms/req   |    0.14 (0.14–0.15) |                0.14 |     0.0% ~ |
| api-areas/imports             | p50 ms       |    9.00 (1.00–9.01) |    12.0 (10.3–14.8) |  +33.7% ❌ |
| api-areas/imports             | p90 ms       |    20.9 (20.8–21.4) |    29.6 (24.7–33.7) |  +41.7% ❌ |
| api-areas/imports             | p99 ms       |    26.5 (26.5–27.1) |    58.7 (31.8–62.8) | +121.5% ❌ |
| api-areas/imports             | req/s        |       418 (410–419) |       294 (265–357) |  -29.8% ❌ |
| api-areas/imports             | RSS peak MiB |       448 (443–457) |       460 (449–461) |    +2.6% ~ |
| api-areas/imports             | CPU ms/req   |    3.06 (3.01–3.20) |    4.37 (3.77–4.70) |  +42.8% ❌ |
| api-areas/invidious-read      | p50 ms       |    5.40 (5.36–5.41) |    5.99 (5.58–6.26) |  +10.9% ❌ |
| api-areas/invidious-read      | p90 ms       |    10.5 (10.4–10.8) |    14.2 (12.6–15.3) |  +35.3% ❌ |
| api-areas/invidious-read      | p99 ms       |    15.0 (14.7–15.2) |    32.0 (17.1–41.0) | +113.3% ❌ |
| api-areas/invidious-read      | req/s        |    1814 (1778–1823) |    1239 (1075–1533) |  -31.7% ❌ |
| api-areas/invidious-read      | RSS peak MiB |       459 (459–459) |       445 (445–445) |   -3.0% ✅ |
| api-areas/invidious-read      | CPU ms/req   |    3.98 (3.98–4.00) |    4.14 (4.07–4.21) |   +4.0% ❌ |
| api-areas/invidious-write     | p50 ms       |    0.87 (0.86–0.90) |    1.03 (1.00–1.04) |  +18.4% ❌ |
| api-areas/invidious-write     | p90 ms       |    1.15 (1.14–1.25) |    1.56 (1.44–1.76) |  +35.7% ❌ |
| api-areas/invidious-write     | p99 ms       |    2.97 (2.94–3.07) |    4.50 (4.00–4.60) |  +51.5% ❌ |
| api-areas/invidious-write     | req/s        |    8380 (7981–8444) |    6462 (6341–6927) |  -22.9% ❌ |
| api-areas/invidious-write     | RSS peak MiB |       460 (460–460) |       450 (450–450) |   -2.2% ✅ |
| api-areas/invidious-write     | CPU ms/req   |    0.42 (0.41–0.44) |    0.49 (0.47–0.49) |  +16.7% ❌ |
