## m3-review-engine (engine) → m4c-control-m3-engine (engine)

- a: 52a2bd3447+dirty on rust-experiment, 2026-12-12T11:02:28.911Z, Apple M1, load 3.25 3.24 3.84
- b: d790ad08f6+dirty on ak/m4-api-parity, 2026-12-12T17:10:28.405Z, Apple M1, load 7.23 7.49 7.62
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                   a |                   b |          Δ |
| ----------------------------- | ------------ | ------------------: | ------------------: | ---------: |
| api-areas/hidden-read         | p50 ms       |    0.56 (0.56–0.57) |    0.97 (0.71–1.04) |  +73.2% ❌ |
| api-areas/hidden-read         | p90 ms       |    1.02 (1.00–1.03) |    1.76 (1.47–2.12) |  +72.5% ❌ |
| api-areas/hidden-read         | p99 ms       |    3.23 (2.99–3.39) |    3.81 (3.40–6.06) |  +18.0% ❌ |
| api-areas/hidden-read         | req/s        | 11811 (11509–11811) |    7193 (5973–8965) |  -39.1% ❌ |
| api-areas/hidden-read         | RSS peak MiB |       374 (373–374) |       376 (375–376) |   +0.5% ❌ |
| api-areas/hidden-read         | CPU ms/req   |    0.53 (0.52–0.53) |    0.55 (0.49–0.56) |    +3.8% ~ |
| api-areas/hidden-write        | p50 ms       |                0.30 |    0.37 (0.37–0.41) |  +23.3% ❌ |
| api-areas/hidden-write        | p90 ms       |    0.46 (0.45–0.47) |    0.74 (0.71–0.80) |  +60.9% ❌ |
| api-areas/hidden-write        | p99 ms       |    1.90 (1.89–1.92) |    2.03 (2.02–2.14) |   +6.8% ❌ |
| api-areas/hidden-write        | req/s        | 23158 (22808–23440) | 17009 (15905–17511) |  -26.6% ❌ |
| api-areas/hidden-write        | RSS peak MiB |       310 (310–310) |                 312 |   +0.7% ❌ |
| api-areas/hidden-write        | CPU ms/req   |                0.14 |    0.13 (0.13–0.14) |    -7.1% ~ |
| api-areas/subscriptions-read  | p50 ms       |    3.43 (3.41–3.58) |    5.76 (4.68–6.59) |  +67.9% ❌ |
| api-areas/subscriptions-read  | p90 ms       |    5.58 (5.44–6.13) |    12.4 (7.41–16.4) | +122.2% ❌ |
| api-areas/subscriptions-read  | p99 ms       |    6.93 (6.93–8.60) |    44.8 (19.7–61.4) | +545.7% ❌ |
| api-areas/subscriptions-read  | req/s        |    2143 (1997–2144) |     1058 (834–1540) |  -50.6% ❌ |
| api-areas/subscriptions-read  | RSS peak MiB |       314 (313–316) |       316 (316–319) |    +0.9% ~ |
| api-areas/subscriptions-read  | CPU ms/req   |    3.33 (3.32–3.43) |    3.86 (3.75–4.33) |  +15.9% ❌ |
| api-areas/subscriptions-write | p50 ms       |    0.33 (0.33–0.34) |    0.50 (0.50–0.51) |  +51.5% ❌ |
| api-areas/subscriptions-write | p90 ms       |    0.51 (0.51–0.54) |    0.83 (0.81–0.86) |  +62.7% ❌ |
| api-areas/subscriptions-write | p99 ms       |    18.0 (16.3–18.1) |    24.3 (22.8–24.3) |  +34.5% ❌ |
| api-areas/subscriptions-write | req/s        |  10352 (9992–10795) |    7337 (7290–7351) |  -29.1% ❌ |
| api-areas/subscriptions-write | RSS peak MiB |       316 (316–316) |       319 (319–319) |   +1.0% ❌ |
| api-areas/subscriptions-write | CPU ms/req   |    0.15 (0.15–0.16) |    0.20 (0.20–0.21) |  +33.3% ❌ |
| api-areas/feed-click          | p50 ms       |    0.35 (0.35–0.36) |    0.61 (0.59–0.63) |  +74.3% ❌ |
| api-areas/feed-click          | p90 ms       |    0.58 (0.58–0.60) |    1.00 (0.96–1.03) |  +72.4% ❌ |
| api-areas/feed-click          | p99 ms       |    8.98 (8.48–9.52) |    13.3 (13.2–13.7) |  +48.2% ❌ |
| api-areas/feed-click          | req/s        | 12386 (12030–12397) |    7692 (7482–7933) |  -37.9% ❌ |
| api-areas/feed-click          | RSS peak MiB |       316 (316–316) |       319 (319–319) |   +0.9% ❌ |
| api-areas/feed-click          | CPU ms/req   |                0.13 |                0.21 |  +61.5% ❌ |
| api-areas/library-read        | p50 ms       |    2.40 (2.39–2.43) |    2.99 (2.76–3.01) |  +24.6% ❌ |
| api-areas/library-read        | p90 ms       |    4.80 (4.73–4.86) |    6.45 (6.33–7.27) |  +34.4% ❌ |
| api-areas/library-read        | p99 ms       |    13.2 (13.1–13.3) |    14.8 (14.7–16.1) |  +12.9% ❌ |
| api-areas/library-read        | req/s        |    2487 (2462–2506) |    2051 (2031–2180) |  -17.5% ❌ |
| api-areas/library-read        | RSS peak MiB |       318 (318–318) |       321 (321–322) |   +0.9% ❌ |
| api-areas/library-read        | CPU ms/req   |    2.42 (2.40–2.44) |    2.51 (2.00–2.67) |    +3.7% ~ |
| api-areas/library-write       | p50 ms       |    0.42 (0.40–0.42) |    0.54 (0.53–0.58) |  +28.6% ❌ |
| api-areas/library-write       | p90 ms       |    0.65 (0.61–0.67) |    0.85 (0.82–0.90) |  +30.8% ❌ |
| api-areas/library-write       | p99 ms       |    2.14 (2.13–2.14) |    2.25 (2.23–2.29) |   +5.1% ❌ |
| api-areas/library-write       | req/s        | 16898 (16745–17627) | 13290 (12601–13647) |  -21.4% ❌ |
| api-areas/library-write       | RSS peak MiB |                 319 |       322 (322–322) |   +1.1% ❌ |
| api-areas/library-write       | CPU ms/req   |    0.16 (0.15–0.16) |    0.20 (0.19–0.21) |  +25.0% ❌ |
| api-areas/library-progress    | p50 ms       |    0.81 (0.81–0.82) |    1.70 (1.17–2.04) | +109.9% ❌ |
| api-areas/library-progress    | p90 ms       |    1.07 (1.07–1.10) |    5.00 (4.12–6.77) | +367.3% ❌ |
| api-areas/library-progress    | p99 ms       |    2.18 (2.16–2.27) |    20.9 (20.4–22.8) | +860.6% ❌ |
| api-areas/library-progress    | req/s        |    9932 (9718–9940) |    3006 (2330–3482) |  -69.7% ❌ |
| api-areas/library-progress    | RSS peak MiB |       375 (375–376) |       388 (387–388) |   +3.3% ❌ |
| api-areas/library-progress    | CPU ms/req   |    0.28 (0.28–0.29) |    0.34 (0.32–0.49) |  +21.4% ❌ |
| api-areas/account-read        | p50 ms       |                0.25 |    0.43 (0.33–0.46) |  +72.0% ❌ |
| api-areas/account-read        | p90 ms       |    0.36 (0.36–0.37) |    0.84 (0.66–0.84) | +133.3% ❌ |
| api-areas/account-read        | p99 ms       |    0.52 (0.52–0.53) |    1.54 (1.23–1.74) | +196.2% ❌ |
| api-areas/account-read        | req/s        | 30053 (29588–30133) | 15589 (15300–20200) |  -48.1% ❌ |
| api-areas/account-read        | RSS peak MiB |                 377 |       389 (389–389) |   +3.1% ❌ |
| api-areas/account-read        | CPU ms/req   |    0.14 (0.14–0.15) |    0.17 (0.16–0.18) |  +21.4% ❌ |
| api-areas/account-write       | p50 ms       |    0.79 (0.78–0.80) |    0.80 (0.79–0.84) |    +1.3% ~ |
| api-areas/account-write       | p90 ms       |    1.03 (1.00–1.04) |    1.02 (1.01–1.67) |    -1.0% ~ |
| api-areas/account-write       | p99 ms       |    2.19 (2.18–2.25) |    2.30 (2.30–4.20) |   +5.0% ❌ |
| api-areas/account-write       | req/s        |    9790 (9678–9965) |    9633 (7828–9771) |    -1.6% ~ |
| api-areas/account-write       | RSS peak MiB |       382 (382–382) |       400 (399–403) |   +4.8% ❌ |
| api-areas/account-write       | CPU ms/req   |    0.34 (0.33–0.36) |    0.33 (0.33–0.38) |    -2.9% ~ |
| api-areas/account-refresh     | p50 ms       |    0.64 (0.63–0.64) |    1.46 (1.27–1.47) | +128.1% ❌ |
| api-areas/account-refresh     | p90 ms       |    1.16 (1.13–1.16) |    3.25 (2.90–3.36) | +180.2% ❌ |
| api-areas/account-refresh     | p99 ms       |    2.06 (1.98–2.06) |    6.38 (6.01–6.41) | +209.7% ❌ |
| api-areas/account-refresh     | req/s        | 10232 (10208–10438) |    4341 (4315–5017) |  -57.6% ❌ |
| api-areas/account-refresh     | RSS peak MiB |       383 (383–383) |       407 (405–407) |   +6.2% ❌ |
| api-areas/account-refresh     | CPU ms/req   |                0.19 |    0.35 (0.32–0.35) |  +84.2% ❌ |
| api-areas/account-refresh     | non-2xx      | 61396 (61248–62626) | 26059 (25892–30102) |  -57.6% ✅ |
| api-areas/imports-status      | p50 ms       |                0.24 |    0.36 (0.29–0.39) |  +50.0% ❌ |
| api-areas/imports-status      | p90 ms       |                0.33 |    0.69 (0.52–0.70) | +109.1% ❌ |
| api-areas/imports-status      | p99 ms       |    0.90 (0.87–0.90) |    1.59 (1.40–1.71) |  +76.7% ❌ |
| api-areas/imports-status      | req/s        | 30368 (30247–30472) | 18458 (17291–22727) |  -39.2% ❌ |
| api-areas/imports-status      | RSS peak MiB |                 383 |                 407 |   +6.2% ❌ |
| api-areas/imports-status      | CPU ms/req   |    0.14 (0.14–0.15) |    0.14 (0.14–0.15) |     0.0% ~ |
| api-areas/imports             | p50 ms       |    9.00 (1.00–9.01) |    10.5 (10.3–10.8) |  +16.9% ❌ |
| api-areas/imports             | p90 ms       |    20.9 (20.8–21.4) |    26.4 (24.5–34.0) |  +26.0% ❌ |
| api-areas/imports             | p99 ms       |    26.5 (26.5–27.1) |    60.7 (31.7–72.0) | +129.0% ❌ |
| api-areas/imports             | req/s        |       418 (410–419) |       315 (280–357) |  -24.7% ❌ |
| api-areas/imports             | RSS peak MiB |       448 (443–457) |       469 (462–472) |   +4.7% ❌ |
| api-areas/imports             | CPU ms/req   |    3.06 (3.01–3.20) |    3.92 (3.65–4.31) |  +28.1% ❌ |
| api-areas/invidious-read      | p50 ms       |    5.40 (5.36–5.41) |    5.34 (5.33–5.75) |    -1.1% ~ |
| api-areas/invidious-read      | p90 ms       |    10.5 (10.4–10.8) |    10.6 (10.5–13.3) |    +1.0% ~ |
| api-areas/invidious-read      | p99 ms       |    15.0 (14.7–15.2) |    15.5 (15.4–29.0) |   +3.2% ❌ |
| api-areas/invidious-read      | req/s        |    1814 (1778–1823) |    1783 (1286–1819) |    -1.7% ~ |
| api-areas/invidious-read      | RSS peak MiB |       459 (459–459) |       474 (474–475) |   +3.4% ❌ |
| api-areas/invidious-read      | CPU ms/req   |    3.98 (3.98–4.00) |    3.95 (3.93–3.97) |   -0.8% ✅ |
| api-areas/invidious-write     | p50 ms       |    0.87 (0.86–0.90) |    1.37 (1.20–1.48) |  +57.5% ❌ |
| api-areas/invidious-write     | p90 ms       |    1.15 (1.14–1.25) |    3.21 (2.96–3.42) | +179.1% ❌ |
| api-areas/invidious-write     | p99 ms       |    2.97 (2.94–3.07) |    6.66 (5.72–6.72) | +124.2% ❌ |
| api-areas/invidious-write     | req/s        |    8380 (7981–8444) |    4546 (4209–4885) |  -45.8% ❌ |
| api-areas/invidious-write     | RSS peak MiB |       460 (460–460) |       473 (473–475) |   +2.7% ❌ |
| api-areas/invidious-write     | CPU ms/req   |    0.42 (0.41–0.44) |    0.54 (0.52–0.56) |  +28.6% ❌ |
