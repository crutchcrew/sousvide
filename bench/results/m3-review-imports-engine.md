## m3-engine (engine) → m3-review-imports-engine (engine)

- a: 4195fb205e+dirty on rust-experiment, 2026-12-12T09:10:23.514Z, Apple M1, load 4.06 4.04 3.84
- b: e847055da4+dirty on ak/fix-import-review-findings, 2026-12-12T10:13:24.963Z, Apple M1, load 3.13 4.2 4.91
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric       |                      a |                      b |         Δ |
| ----------------------------- | ------------ | ---------------------: | ---------------------: | --------: |
| pages/home                    | (only in a)  |                        |                        |           |
| pages/watch                   | (only in a)  |                        |                        |           |
| pages/history                 | (only in a)  |                        |                        |           |
| pages/latest                  | (only in a)  |                        |                        |           |
| api-json/playlists            | (only in a)  |                        |                        |           |
| api-json/history              | (only in a)  |                        |                        |           |
| api-json/subscriptions        | (only in a)  |                        |                        |           |
| api-json/auth-feed            | (only in a)  |                        |                        |           |
| api-json/feed                 | (only in a)  |                        |                        |           |
| api-areas/hidden-read         | p50 ms       |       0.56 (0.55–0.58) |       0.58 (0.53–0.63) |   +3.6% ~ |
| api-areas/hidden-read         | p90 ms       |       1.00 (0.97–1.05) |       1.08 (0.93–1.22) |   +8.0% ~ |
| api-areas/hidden-read         | p99 ms       |       3.81 (3.70–3.93) |       3.15 (1.86–3.61) | -17.3% ✅ |
| api-areas/hidden-read         | req/s        |    11502 (11047–11850) |     10775 (9821–13081) |   -6.3% ~ |
| api-areas/hidden-read         | RSS peak MiB |                    597 |          371 (308–371) | -37.8% ✅ |
| api-areas/hidden-read         | CPU ms/req   |       0.51 (0.50–0.54) |       0.44 (0.43–0.45) | -13.7% ✅ |
| api-areas/hidden-write        | p50 ms       |                   0.31 |       0.32 (0.31–0.35) |   +3.2% ~ |
| api-areas/hidden-write        | p90 ms       |                   0.46 |       0.52 (0.49–0.54) | +13.0% ❌ |
| api-areas/hidden-write        | p99 ms       |                   1.85 |       1.82 (1.76–1.83) |  -1.6% ✅ |
| api-areas/hidden-write        | req/s        |    22928 (22874–22932) |    22059 (20367–22365) |  -3.8% ❌ |
| api-areas/hidden-write        | RSS peak MiB |                    597 |          308 (308–308) | -48.3% ✅ |
| api-areas/hidden-write        | CPU ms/req   |                   0.14 |       0.14 (0.13–0.15) |    0.0% ~ |
| api-areas/subscriptions-read  | p50 ms       |       3.41 (3.34–3.50) |       3.60 (3.47–3.69) |   +5.6% ~ |
| api-areas/subscriptions-read  | p90 ms       |       5.65 (5.46–5.70) |       5.96 (5.27–6.38) |   +5.5% ~ |
| api-areas/subscriptions-read  | p99 ms       |       6.92 (6.87–7.13) |       8.44 (6.90–10.0) |  +22.0% ~ |
| api-areas/subscriptions-read  | req/s        |       2155 (2089–2156) |       1955 (1941–2148) |   -9.3% ~ |
| api-areas/subscriptions-read  | RSS peak MiB |          598 (598–598) |          312 (312–314) | -47.8% ✅ |
| api-areas/subscriptions-read  | CPU ms/req   |       3.33 (3.32–3.35) |       3.39 (3.31–3.41) |   +1.8% ~ |
| api-areas/subscriptions-write | p50 ms       |                   0.35 |       0.45 (0.39–0.48) | +28.6% ❌ |
| api-areas/subscriptions-write | p90 ms       |       0.53 (0.53–0.54) |       0.75 (0.74–0.78) | +41.5% ❌ |
| api-areas/subscriptions-write | p99 ms       |       20.1 (18.6–20.2) |       20.0 (17.4–20.0) |   -0.5% ~ |
| api-areas/subscriptions-write | req/s        |       9526 (9400–9900) |       8392 (8162–9068) | -11.9% ❌ |
| api-areas/subscriptions-write | RSS peak MiB |                    598 |          314 (314–314) | -47.5% ✅ |
| api-areas/subscriptions-write | CPU ms/req   |                   0.16 |       0.18 (0.17–0.19) | +12.5% ❌ |
| api-areas/feed-click          | p50 ms       |       0.38 (0.38–0.39) |       0.49 (0.38–0.57) |  +28.9% ~ |
| api-areas/feed-click          | p90 ms       |       0.62 (0.62–0.64) |       0.96 (0.75–1.02) | +54.8% ❌ |
| api-areas/feed-click          | p99 ms       |       9.00 (8.90–10.4) |       11.2 (9.90–12.1) |  +24.7% ~ |
| api-areas/feed-click          | req/s        |    11623 (11212–11936) |      8388 (8374–10780) | -27.8% ❌ |
| api-areas/feed-click          | RSS peak MiB |          598 (598–598) |          314 (314–314) | -47.4% ✅ |
| api-areas/feed-click          | CPU ms/req   |       0.14 (0.14–0.15) |       0.17 (0.14–0.19) |  +21.4% ~ |
| api-areas/library-read        | p50 ms       |                   2.42 |       3.18 (2.51–3.37) | +31.4% ❌ |
| api-areas/library-read        | p90 ms       |       4.87 (4.87–4.90) |       7.90 (5.06–8.52) | +62.2% ❌ |
| api-areas/library-read        | p99 ms       |       12.7 (12.4–12.8) |       16.5 (13.7–17.4) | +30.5% ❌ |
| api-areas/library-read        | req/s        |       2486 (2481–2498) |       1880 (1770–2381) | -24.4% ❌ |
| api-areas/library-read        | RSS peak MiB |          599 (599–599) |          317 (317–317) | -47.1% ✅ |
| api-areas/library-read        | CPU ms/req   |       2.44 (2.44–2.46) |       2.53 (2.53–2.84) |  +3.7% ❌ |
| api-areas/library-write       | p50 ms       |       0.43 (0.42–0.44) |       0.41 (0.41–0.42) |   -4.7% ~ |
| api-areas/library-write       | p90 ms       |       0.65 (0.65–0.70) |       0.63 (0.62–0.67) |   -3.1% ~ |
| api-areas/library-write       | p99 ms       |       2.04 (2.03–2.05) |       2.17 (2.16–2.17) |  +6.4% ❌ |
| api-areas/library-write       | req/s        |    16614 (16060–16887) |    17327 (16469–17351) |   +4.3% ~ |
| api-areas/library-write       | RSS peak MiB |          599 (599–599) |          317 (317–317) | -47.0% ✅ |
| api-areas/library-write       | CPU ms/req   |       0.18 (0.18–0.19) |       0.16 (0.16–0.17) | -11.1% ✅ |
| api-areas/library-progress    | p50 ms       |       0.36 (0.35–0.37) |       0.36 (0.36–0.37) |    0.0% ~ |
| api-areas/library-progress    | p90 ms       |       0.52 (0.51–0.54) |       0.52 (0.51–0.53) |    0.0% ~ |
| api-areas/library-progress    | p99 ms       |       1.26 (1.26–1.27) |       1.35 (1.32–1.35) |  +7.1% ❌ |
| api-areas/library-progress    | req/s        |    20585 (19944–20736) |    20299 (19951–20577) |   -1.4% ~ |
| api-areas/library-progress    | RSS peak MiB |                    604 |          326 (326–326) | -46.0% ✅ |
| api-areas/library-progress    | CPU ms/req   |       0.20 (0.20–0.21) |       0.21 (0.20–0.21) |   +5.0% ~ |
| api-areas/account-read        | p50 ms       |                   0.25 |                   0.25 |    0.0% ~ |
| api-areas/account-read        | p90 ms       |       0.36 (0.36–0.37) |       0.36 (0.36–0.37) |    0.0% ~ |
| api-areas/account-read        | p99 ms       |       0.51 (0.51–0.52) |       0.52 (0.52–0.53) |   +2.0% ~ |
| api-areas/account-read        | req/s        |    29969 (29911–30149) |    30125 (29897–30371) |   +0.5% ~ |
| api-areas/account-read        | RSS peak MiB |          606 (606–606) |                    328 | -45.9% ✅ |
| api-areas/account-read        | CPU ms/req   |                   0.14 |                   0.14 |    0.0% ~ |
| api-areas/account-write       | p50 ms       |       0.80 (0.79–0.80) |       0.78 (0.77–0.79) |   -2.5% ~ |
| api-areas/account-write       | p90 ms       |       1.02 (1.00–1.03) |       1.01 (0.99–1.03) |   -1.0% ~ |
| api-areas/account-write       | p99 ms       |       2.21 (2.19–2.22) |       2.15 (2.15–2.24) |   -2.7% ~ |
| api-areas/account-write       | req/s        |       9799 (9746–9931) |      9914 (9715–10082) |   +1.2% ~ |
| api-areas/account-write       | RSS peak MiB |          608 (607–609) |          363 (363–363) | -40.3% ✅ |
| api-areas/account-write       | CPU ms/req   |       0.35 (0.34–0.35) |       0.34 (0.33–0.35) |   -2.9% ~ |
| api-areas/account-refresh     | p50 ms       |                   0.15 |                   0.14 |  -6.7% ✅ |
| api-areas/account-refresh     | p90 ms       |       0.21 (0.21–0.22) |                   0.21 |    0.0% ~ |
| api-areas/account-refresh     | p99 ms       |       0.29 (0.28–0.30) |                   0.29 |    0.0% ~ |
| api-areas/account-refresh     | req/s        |    51759 (50251–52250) |    52680 (52616–53213) |  +1.8% ✅ |
| api-areas/account-refresh     | RSS peak MiB |                    609 |                    363 | -40.4% ✅ |
| api-areas/account-refresh     | CPU ms/req   |       0.05 (0.05–0.06) |                   0.05 |    0.0% ~ |
| api-areas/account-refresh     | non-2xx      | 310555 (301504–313500) | 316078 (315694–319274) |  +1.8% ❌ |
| api-areas/imports-status      | p50 ms       |                   0.24 |                   0.24 |    0.0% ~ |
| api-areas/imports-status      | p90 ms       |                   0.33 |                   0.34 |  +3.0% ❌ |
| api-areas/imports-status      | p99 ms       |       0.84 (0.81–0.87) |       0.90 (0.79–0.91) |   +7.1% ~ |
| api-areas/imports-status      | req/s        |    30368 (30296–30443) |    30005 (29599–30015) |  -1.2% ❌ |
| api-areas/imports-status      | RSS peak MiB |          609 (609–609) |          363 (363–363) | -40.4% ✅ |
| api-areas/imports-status      | CPU ms/req   |                   0.14 |       0.15 (0.14–0.15) |   +7.1% ~ |
| api-areas/imports             | p50 ms       |       8.96 (8.73–9.20) |       9.10 (8.99–9.10) |   +1.6% ~ |
| api-areas/imports             | p90 ms       |       20.6 (20.3–20.7) |       21.3 (21.0–21.6) |  +3.0% ❌ |
| api-areas/imports             | p99 ms       |       25.7 (25.7–26.5) |       26.8 (26.2–27.4) |   +4.2% ~ |
| api-areas/imports             | req/s        |          424 (421–428) |          413 (407–415) |  -2.5% ❌ |
| api-areas/imports             | RSS peak MiB |          626 (624–628) |          463 (453–503) | -26.0% ✅ |
| api-areas/imports             | CPU ms/req   |       3.02 (2.96–3.06) |       3.10 (3.04–3.25) |   +2.6% ~ |
| api-areas/invidious-read      | p50 ms       |                   5.38 |       5.37 (5.36–5.41) |   -0.2% ~ |
| api-areas/invidious-read      | p90 ms       |       10.5 (10.4–10.5) |       10.3 (10.2–10.5) |   -1.9% ~ |
| api-areas/invidious-read      | p99 ms       |       14.8 (14.8–14.8) |       14.6 (14.5–15.0) |   -1.5% ~ |
| api-areas/invidious-read      | req/s        |       1814 (1810–1816) |       1846 (1812–1848) |   +1.7% ~ |
| api-areas/invidious-read      | RSS peak MiB |          694 (692–694) |          505 (503–505) | -27.2% ✅ |
| api-areas/invidious-read      | CPU ms/req   |       3.97 (3.95–3.97) |       3.93 (3.93–3.95) |   -1.0% ~ |
| api-areas/invidious-write     | p50 ms       |       0.52 (0.51–0.52) |       0.50 (0.49–0.51) |   -3.8% ~ |
| api-areas/invidious-write     | p90 ms       |       0.81 (0.78–0.81) |       0.77 (0.76–0.79) |   -4.9% ~ |
| api-areas/invidious-write     | p99 ms       |       2.53 (2.49–2.60) |       2.70 (2.63–2.74) |  +6.7% ❌ |
| api-areas/invidious-write     | req/s        |    12864 (12743–13133) |    13406 (13121–13428) |   +4.2% ~ |
| api-areas/invidious-write     | RSS peak MiB |          692 (692–692) |          503 (503–503) | -27.3% ✅ |
| api-areas/invidious-write     | CPU ms/req   |       0.26 (0.25–0.26) |                   0.24 |  -7.7% ✅ |
| media/ceiling-8mib            | (only in a)  |                        |                        |           |
| media/proxy-8mib              | (only in a)  |                        |                        |           |
| media/videoplayback-8mib      | (only in a)  |                        |                        |           |
| media/proxy-ttfb              | (only in a)  |                        |                        |           |
| images/vi                     | (only in a)  |                        |                        |           |
| images/transform-cold         | (only in a)  |                        |                        |           |
| images/transform-warm         | (only in a)  |                        |                        |           |
| maintenance/history-page      | (only in a)  |                        |                        |           |
