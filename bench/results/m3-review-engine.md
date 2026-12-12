## m3-ts (ts) → m3-review-engine (engine)

- a: 4195fb205e+dirty on rust-experiment, 2026-12-12T08:58:28.706Z, Apple M1, load 5.14 4.43 3.87
- b: 52a2bd3447+dirty on rust-experiment, 2026-12-12T11:02:28.911Z, Apple M1, load 3.25 3.24 3.84
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                   a |                   b |           Δ |
| ----------------------------- | ------------ | ------------------: | ------------------: | ----------: |
| pages/home                    | (only in a)  |                     |                     |             |
| pages/watch                   | (only in a)  |                     |                     |             |
| pages/history                 | (only in a)  |                     |                     |             |
| pages/latest                  | (only in a)  |                     |                     |             |
| api-json/playlists            | (only in a)  |                     |                     |             |
| api-json/history              | (only in a)  |                     |                     |             |
| api-json/subscriptions        | (only in a)  |                     |                     |             |
| api-json/auth-feed            | (only in a)  |                     |                     |             |
| api-json/feed                 | (only in a)  |                     |                     |             |
| api-areas/hidden-read         | p50 ms       |    3.30 (3.25–3.34) |    0.56 (0.56–0.57) |   -83.0% ✅ |
| api-areas/hidden-read         | p90 ms       |    6.31 (6.22–6.33) |    1.02 (1.00–1.03) |   -83.8% ✅ |
| api-areas/hidden-read         | p99 ms       |    8.06 (7.90–8.33) |    3.23 (2.99–3.39) |   -59.9% ✅ |
| api-areas/hidden-read         | req/s        |    2108 (2055–2158) | 11811 (11509–11811) |  +460.4% ✅ |
| api-areas/hidden-read         | RSS peak MiB |       596 (596–596) |       374 (373–374) |   -37.3% ✅ |
| api-areas/hidden-read         | CPU ms/req   |    0.51 (0.48–0.52) |    0.53 (0.52–0.53) |     +3.9% ~ |
| api-areas/hidden-write        | p50 ms       |    0.66 (0.65–0.66) |                0.30 |   -54.5% ✅ |
| api-areas/hidden-write        | p90 ms       |    1.25 (1.23–1.26) |    0.46 (0.45–0.47) |   -63.2% ✅ |
| api-areas/hidden-write        | p99 ms       |    4.16 (4.14–4.21) |    1.90 (1.89–1.92) |   -54.3% ✅ |
| api-areas/hidden-write        | req/s        |    9086 (9052–9166) | 23158 (22808–23440) |  +154.9% ✅ |
| api-areas/hidden-write        | RSS peak MiB |       596 (596–596) |       310 (310–310) |   -48.0% ✅ |
| api-areas/hidden-write        | CPU ms/req   |                0.12 |                0.14 |   +16.7% ❌ |
| api-areas/subscriptions-read  | p50 ms       |    37.0 (36.4–37.2) |    3.43 (3.41–3.58) |   -90.7% ✅ |
| api-areas/subscriptions-read  | p90 ms       |    72.1 (70.9–72.8) |    5.58 (5.44–6.13) |   -92.3% ✅ |
| api-areas/subscriptions-read  | p99 ms       |    75.1 (74.6–78.0) |    6.93 (6.93–8.60) |   -90.8% ✅ |
| api-areas/subscriptions-read  | req/s        |       190 (189–193) |    2143 (1997–2144) | +1027.2% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB |       600 (600–600) |       314 (313–316) |   -47.7% ✅ |
| api-areas/subscriptions-read  | CPU ms/req   |    5.35 (5.30–5.39) |    3.33 (3.32–3.43) |   -37.8% ✅ |
| api-areas/subscriptions-write | p50 ms       |    0.80 (0.79–0.80) |    0.33 (0.33–0.34) |   -58.8% ✅ |
| api-areas/subscriptions-write | p90 ms       |    1.54 (1.51–1.56) |    0.51 (0.51–0.54) |   -66.9% ✅ |
| api-areas/subscriptions-write | p99 ms       |    22.3 (22.1–22.5) |    18.0 (16.3–18.1) |   -19.1% ✅ |
| api-areas/subscriptions-write | req/s        |    5444 (5413–5472) |  10352 (9992–10795) |   +90.2% ✅ |
| api-areas/subscriptions-write | RSS peak MiB |       600 (600–600) |       316 (316–316) |   -47.4% ✅ |
| api-areas/subscriptions-write | CPU ms/req   |                0.16 |    0.15 (0.15–0.16) |     -6.3% ~ |
| api-areas/feed-click          | p50 ms       |    1.08 (1.08–1.10) |    0.35 (0.35–0.36) |   -67.6% ✅ |
| api-areas/feed-click          | p90 ms       |    2.18 (2.15–2.21) |    0.58 (0.58–0.60) |   -73.4% ✅ |
| api-areas/feed-click          | p99 ms       |    13.9 (13.7–14.0) |    8.98 (8.48–9.52) |   -35.3% ✅ |
| api-areas/feed-click          | req/s        |    4615 (4587–4708) | 12386 (12030–12397) |  +168.4% ✅ |
| api-areas/feed-click          | RSS peak MiB |                 600 |       316 (316–316) |   -47.3% ✅ |
| api-areas/feed-click          | CPU ms/req   |    0.20 (0.20–0.21) |                0.13 |   -35.0% ✅ |
| api-areas/library-read        | p50 ms       |    14.4 (14.4–14.7) |    2.40 (2.39–2.43) |   -83.4% ✅ |
| api-areas/library-read        | p90 ms       |    27.2 (27.1–27.5) |    4.80 (4.73–4.86) |   -82.4% ✅ |
| api-areas/library-read        | p99 ms       |    30.7 (30.6–31.0) |    13.2 (13.1–13.3) |   -57.2% ✅ |
| api-areas/library-read        | req/s        |       492 (488–493) |    2487 (2462–2506) |  +405.1% ✅ |
| api-areas/library-read        | RSS peak MiB |                 600 |       318 (318–318) |   -46.9% ✅ |
| api-areas/library-read        | CPU ms/req   |    2.09 (2.07–2.13) |    2.42 (2.40–2.44) |   +15.8% ❌ |
| api-areas/library-write       | p50 ms       |    1.26 (1.25–1.28) |    0.42 (0.40–0.42) |   -66.7% ✅ |
| api-areas/library-write       | p90 ms       |    2.48 (2.46–2.51) |    0.65 (0.61–0.67) |   -73.8% ✅ |
| api-areas/library-write       | p99 ms       |    5.53 (5.52–5.57) |    2.14 (2.13–2.14) |   -61.3% ✅ |
| api-areas/library-write       | req/s        |    4982 (4869–5038) | 16898 (16745–17627) |  +239.2% ✅ |
| api-areas/library-write       | RSS peak MiB |       600 (600–600) |                 319 |   -46.8% ✅ |
| api-areas/library-write       | CPU ms/req   |    0.21 (0.21–0.22) |    0.16 (0.15–0.16) |   -23.8% ✅ |
| api-areas/library-progress    | p50 ms       |                1.25 |    0.81 (0.81–0.82) |   -35.2% ✅ |
| api-areas/library-progress    | p90 ms       |    2.47 (2.46–2.47) |    1.07 (1.07–1.10) |   -56.7% ✅ |
| api-areas/library-progress    | p99 ms       |    3.50 (3.45–3.57) |    2.18 (2.16–2.27) |   -37.7% ✅ |
| api-areas/library-progress    | req/s        |    5403 (5327–5407) |    9932 (9718–9940) |   +83.8% ✅ |
| api-areas/library-progress    | RSS peak MiB |                 600 |       375 (375–376) |   -37.4% ✅ |
| api-areas/library-progress    | CPU ms/req   |                0.21 |    0.28 (0.28–0.29) |   +33.3% ❌ |
| api-areas/account-read        | p50 ms       |    0.72 (0.72–0.73) |                0.25 |   -65.3% ✅ |
| api-areas/account-read        | p90 ms       |    1.39 (1.38–1.40) |    0.36 (0.36–0.37) |   -74.1% ✅ |
| api-areas/account-read        | p99 ms       |    2.35 (2.32–2.36) |    0.52 (0.52–0.53) |   -77.9% ✅ |
| api-areas/account-read        | req/s        |    9420 (9344–9456) | 30053 (29588–30133) |  +219.0% ✅ |
| api-areas/account-read        | RSS peak MiB |                 616 |                 377 |   -38.8% ✅ |
| api-areas/account-read        | CPU ms/req   |                0.12 |    0.14 (0.14–0.15) |   +16.7% ❌ |
| api-areas/account-write       | p50 ms       |    1.00 (1.00–1.01) |    0.79 (0.78–0.80) |   -21.0% ✅ |
| api-areas/account-write       | p90 ms       |    1.92 (1.91–1.92) |    1.03 (1.00–1.04) |   -46.4% ✅ |
| api-areas/account-write       | p99 ms       |    3.65 (3.63–3.66) |    2.19 (2.18–2.25) |   -40.0% ✅ |
| api-areas/account-write       | req/s        |    6507 (6465–6562) |    9790 (9678–9965) |   +50.5% ✅ |
| api-areas/account-write       | RSS peak MiB |                 616 |       382 (382–382) |   -38.0% ✅ |
| api-areas/account-write       | CPU ms/req   |                0.17 |    0.34 (0.33–0.36) |  +100.0% ❌ |
| api-areas/account-refresh     | p50 ms       |    0.53 (0.53–0.54) |    0.64 (0.63–0.64) |   +20.8% ❌ |
| api-areas/account-refresh     | p90 ms       |    1.02 (1.00–1.03) |    1.16 (1.13–1.16) |   +13.7% ❌ |
| api-areas/account-refresh     | p99 ms       |    1.77 (1.56–1.81) |    2.06 (1.98–2.06) |   +16.4% ❌ |
| api-areas/account-refresh     | req/s        | 12771 (12663–12916) | 10232 (10208–10438) |   -19.9% ❌ |
| api-areas/account-refresh     | RSS peak MiB |                 616 |       383 (383–383) |   -37.8% ✅ |
| api-areas/account-refresh     | CPU ms/req   |    0.09 (0.08–0.09) |                0.19 |  +111.1% ❌ |
| api-areas/account-refresh     | non-2xx      | 76627 (75976–77499) | 61396 (61248–62626) |   -19.9% ✅ |
| api-areas/imports-status      | p50 ms       |    0.67 (0.66–0.67) |                0.24 |   -64.2% ✅ |
| api-areas/imports-status      | p90 ms       |    1.28 (1.27–1.28) |                0.33 |   -74.2% ✅ |
| api-areas/imports-status      | p99 ms       |    2.41 (2.41–2.43) |    0.90 (0.87–0.90) |   -62.7% ✅ |
| api-areas/imports-status      | req/s        |    9432 (9412–9486) | 30368 (30247–30472) |  +222.0% ✅ |
| api-areas/imports-status      | RSS peak MiB |       616 (616–616) |                 383 |   -37.8% ✅ |
| api-areas/imports-status      | CPU ms/req   |                0.12 |    0.14 (0.14–0.15) |   +16.7% ❌ |
| api-areas/imports             | p50 ms       |    12.3 (12.1–12.4) |    9.00 (1.00–9.01) |   -26.8% ✅ |
| api-areas/imports             | p90 ms       |    17.6 (17.2–18.0) |    20.9 (20.8–21.4) |   +19.1% ❌ |
| api-areas/imports             | p99 ms       |    54.9 (51.8–60.4) |    26.5 (26.5–27.1) |   -51.7% ✅ |
| api-areas/imports             | req/s        |       353 (343–357) |       418 (410–419) |   +18.5% ✅ |
| api-areas/imports             | RSS peak MiB |       649 (643–661) |       448 (443–457) |   -30.9% ✅ |
| api-areas/imports             | CPU ms/req   |    3.01 (2.99–3.16) |    3.06 (3.01–3.20) |     +1.7% ~ |
| api-areas/invidious-read      | p50 ms       |    22.0 (21.4–22.1) |    5.40 (5.36–5.41) |   -75.5% ✅ |
| api-areas/invidious-read      | p90 ms       |    42.2 (41.9–42.7) |    10.5 (10.4–10.8) |   -75.1% ✅ |
| api-areas/invidious-read      | p99 ms       |    60.7 (60.6–61.7) |    15.0 (14.7–15.2) |   -75.3% ✅ |
| api-areas/invidious-read      | req/s        |       303 (300–305) |    1814 (1778–1823) |  +497.9% ✅ |
| api-areas/invidious-read      | RSS peak MiB |       678 (674–680) |       459 (459–459) |   -32.4% ✅ |
| api-areas/invidious-read      | CPU ms/req   |    3.50 (3.48–3.58) |    3.98 (3.98–4.00) |   +13.7% ❌ |
| api-areas/invidious-write     | p50 ms       |    1.82 (1.77–1.83) |    0.87 (0.86–0.90) |   -52.2% ✅ |
| api-areas/invidious-write     | p90 ms       |    3.59 (3.50–3.61) |    1.15 (1.14–1.25) |   -68.0% ✅ |
| api-areas/invidious-write     | p99 ms       |    6.73 (6.56–6.76) |    2.97 (2.94–3.07) |   -55.9% ✅ |
| api-areas/invidious-write     | req/s        |    3588 (3524–3639) |    8380 (7981–8444) |  +133.5% ✅ |
| api-areas/invidious-write     | RSS peak MiB |       692 (680–704) |       460 (460–460) |   -33.4% ✅ |
| api-areas/invidious-write     | CPU ms/req   |    0.29 (0.29–0.30) |    0.42 (0.41–0.44) |   +44.8% ❌ |
| media/ceiling-8mib            | (only in a)  |                     |                     |             |
| media/proxy-8mib              | (only in a)  |                     |                     |             |
| media/videoplayback-8mib      | (only in a)  |                     |                     |             |
| media/proxy-ttfb              | (only in a)  |                     |                     |             |
| images/vi                     | (only in a)  |                     |                     |             |
| images/transform-cold         | (only in a)  |                     |                     |             |
| images/transform-warm         | (only in a)  |                     |                     |             |
| maintenance/history-page      | (only in a)  |                     |                     |             |
