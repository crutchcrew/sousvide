## m4-ts (ts) → m4-engine (engine)

- a: f700a2e194 on rust-experiment, 2026-12-12T17:40:23.640Z, Apple M1, load 2.42 3.02 4.78
- b: f700a2e194+dirty on rust-experiment, 2026-12-12T17:52:13.603Z, Apple M1, load 2.59 2.92 3.64
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric              |                   a |                      b |           Δ |
| ----------------------------- | ------------------- | ------------------: | ---------------------: | ----------: |
| pages/home                    | p50 ms              |    1.41 (1.40–1.43) |       1.56 (1.52–1.56) |   +10.6% ❌ |
| pages/home                    | p90 ms              |    1.74 (1.73–1.83) |       1.84 (1.73–1.91) |     +5.7% ~ |
| pages/home                    | p99 ms              |    3.31 (3.15–3.99) |       3.18 (3.14–3.19) |     -3.9% ~ |
| pages/home                    | req/s               |       649 (623–657) |          599 (598–623) |    -7.7% ❌ |
| pages/home                    | RSS peak MiB        |       376 (358–376) |          406 (403–407) |    +8.0% ❌ |
| pages/home                    | CPU ms/req          |    1.57 (1.45–1.59) |       1.69 (1.57–1.71) |     +7.6% ~ |
| pages/watch                   | p50 ms              |    1.99 (1.98–2.00) |       2.15 (2.08–2.15) |    +8.0% ❌ |
| pages/watch                   | p90 ms              |    2.31 (2.21–2.34) |       2.43 (2.31–2.50) |     +5.2% ~ |
| pages/watch                   | p99 ms              |    7.62 (6.71–8.12) |       7.91 (6.06–8.10) |     +3.8% ~ |
| pages/watch                   | req/s               |       459 (455–464) |          439 (428–452) |    -4.4% ❌ |
| pages/watch                   | RSS peak MiB        |       484 (391–491) |          532 (459–550) |     +9.9% ~ |
| pages/watch                   | CPU ms/req          |    2.24 (2.19–2.30) |       2.37 (2.36–2.43) |    +5.8% ❌ |
| pages/history                 | p50 ms              |    4.67 (4.51–4.81) |       4.89 (4.69–5.01) |     +4.7% ~ |
| pages/history                 | p90 ms              |    6.92 (6.29–7.14) |       6.90 (5.88–7.04) |     -0.3% ~ |
| pages/history                 | p99 ms              |    9.16 (7.71–11.1) |       8.82 (7.58–9.32) |     -3.7% ~ |
| pages/history                 | req/s               |       188 (184–197) |          192 (182–199) |     +2.0% ~ |
| pages/history                 | RSS peak MiB        |       527 (525–562) |          581 (581–588) |   +10.4% ❌ |
| pages/history                 | CPU ms/req          |    5.77 (5.50–6.19) |       6.05 (5.73–6.51) |     +4.9% ~ |
| pages/latest                  | p50 ms              |    14.4 (14.4–14.4) |       14.2 (14.1–14.2) |    -1.5% ✅ |
| pages/latest                  | p90 ms              |    16.7 (16.5–17.0) |       16.0 (16.0–16.3) |    -3.7% ✅ |
| pages/latest                  | p99 ms              |    19.6 (18.4–22.1) |       17.6 (17.0–18.6) |     -9.9% ~ |
| pages/latest                  | req/s               |    66.5 (66.1–66.9) |       68.1 (67.6–68.4) |    +2.4% ✅ |
| pages/latest                  | RSS peak MiB        |       548 (547–548) |          597 (596–598) |    +9.0% ❌ |
| pages/latest                  | CPU ms/req          |    15.7 (15.4–15.8) |       15.2 (15.0–15.4) |     -3.0% ~ |
| api-json/playlists            | p50 ms              |    1.05 (1.04–1.05) |       0.27 (0.27–0.28) |   -74.3% ✅ |
| api-json/playlists            | p90 ms              |    2.03 (2.01–2.04) |       0.39 (0.39–0.41) |   -80.8% ✅ |
| api-json/playlists            | p99 ms              |    3.16 (3.02–3.70) |       2.26 (2.14–2.28) |   -28.5% ✅ |
| api-json/playlists            | req/s               |    6349 (6262–6484) |    24291 (23983–24376) |  +282.6% ✅ |
| api-json/playlists            | RSS peak MiB        |                 548 |          542 (542–542) |    -1.2% ✅ |
| api-json/playlists            | CPU ms/req          |    0.18 (0.17–0.18) |                   0.20 |   +11.1% ❌ |
| api-json/history              | p50 ms              |    18.1 (18.1–18.3) |       1.75 (1.74–1.77) |   -90.3% ✅ |
| api-json/history              | p90 ms              |    35.2 (35.2–35.8) |       2.95 (2.89–3.03) |   -91.6% ✅ |
| api-json/history              | p99 ms              |    38.3 (38.1–41.0) |       9.46 (9.23–9.57) |   -75.3% ✅ |
| api-json/history              | req/s               |       380 (380–384) |       3662 (3607–3717) |  +863.2% ✅ |
| api-json/history              | RSS peak MiB        |       549 (549–549) |          545 (545–545) |    -0.7% ✅ |
| api-json/history              | CPU ms/req          |    2.70 (2.66–2.70) |       1.74 (1.71–1.76) |   -35.6% ✅ |
| api-json/subscriptions        | p50 ms              |    6.12 (6.08–6.16) |       1.05 (1.02–1.06) |   -82.8% ✅ |
| api-json/subscriptions        | p90 ms              |    12.1 (12.0–12.1) |       1.88 (1.84–1.90) |   -84.4% ✅ |
| api-json/subscriptions        | p99 ms              |    14.4 (14.0–14.5) |       4.72 (4.70–4.73) |   -67.2% ✅ |
| api-json/subscriptions        | req/s               |    1093 (1088–1109) |       6208 (6163–6301) |  +467.7% ✅ |
| api-json/subscriptions        | RSS peak MiB        |       549 (549–549) |          546 (546–546) |    -0.6% ✅ |
| api-json/subscriptions        | CPU ms/req          |    0.95 (0.95–0.96) |       1.05 (1.05–1.06) |   +10.5% ❌ |
| api-json/auth-feed            | p50 ms              |    46.5 (46.4–47.1) |       7.27 (7.27–7.72) |   -84.4% ✅ |
| api-json/auth-feed            | p90 ms              |    90.0 (89.9–90.7) |       11.5 (11.5–12.0) |   -87.2% ✅ |
| api-json/auth-feed            | p99 ms              |     98.8 (98.1–101) |       14.9 (14.6–16.4) |   -85.0% ✅ |
| api-json/auth-feed            | req/s               |       151 (149–152) |        1001 (953–1006) |  +561.4% ✅ |
| api-json/auth-feed            | RSS peak MiB        |       550 (550–550) |          550 (550–550) |     -0.1% ~ |
| api-json/auth-feed            | CPU ms/req          |    6.68 (6.66–6.82) |       7.39 (7.32–7.41) |   +10.6% ❌ |
| api-json/feed                 | p50 ms              |    94.0 (82.2–96.8) |       93.8 (81.8–97.5) |     -0.3% ~ |
| api-json/feed                 | p90 ms              |       164 (140–170) |          163 (135–172) |     -0.6% ~ |
| api-json/feed                 | p99 ms              |       198 (181–206) |          195 (180–203) |     -1.3% ~ |
| api-json/feed                 | req/s               |    78.2 (76.1–90.3) |       78.7 (75.6–90.1) |     +0.6% ~ |
| api-json/feed                 | RSS peak MiB        |                 551 |          554 (554–554) |    +0.5% ❌ |
| api-json/feed                 | CPU ms/req          |    7.86 (7.30–8.08) |       8.02 (7.59–8.13) |     +2.0% ~ |
| api-areas/hidden-read         | p50 ms              |    3.31 (3.15–3.31) |       0.53 (0.53–0.55) |   -84.0% ✅ |
| api-areas/hidden-read         | p90 ms              |    6.31 (6.12–6.32) |       0.88 (0.88–0.92) |   -86.1% ✅ |
| api-areas/hidden-read         | p99 ms              |    8.23 (8.14–8.34) |       4.26 (4.18–4.28) |   -48.2% ✅ |
| api-areas/hidden-read         | req/s               |    2089 (2086–2145) |    11672 (11377–11798) |  +458.6% ✅ |
| api-areas/hidden-read         | RSS peak MiB        |                 551 |          554 (554–554) |    +0.6% ❌ |
| api-areas/hidden-read         | CPU ms/req          |    0.50 (0.49–0.51) |       0.52 (0.52–0.53) |    +4.0% ❌ |
| api-areas/hidden-write        | p50 ms              |    0.66 (0.65–0.67) |       0.29 (0.29–0.30) |   -56.1% ✅ |
| api-areas/hidden-write        | p90 ms              |    1.27 (1.25–1.27) |       0.44 (0.44–0.46) |   -65.4% ✅ |
| api-areas/hidden-write        | p99 ms              |    4.61 (4.51–4.63) |       1.99 (1.99–2.01) |   -56.8% ✅ |
| api-areas/hidden-write        | req/s               |    8886 (8878–9008) |    23551 (23008–23656) |  +165.0% ✅ |
| api-areas/hidden-write        | RSS peak MiB        |                 551 |          554 (554–554) |    +0.6% ❌ |
| api-areas/hidden-write        | CPU ms/req          |                0.12 |                   0.14 |   +16.7% ❌ |
| api-areas/subscriptions-read  | p50 ms              |    37.2 (37.0–37.4) |       2.02 (2.01–2.06) |   -94.6% ✅ |
| api-areas/subscriptions-read  | p90 ms              |    72.4 (72.3–73.2) |       3.14 (3.08–3.21) |   -95.7% ✅ |
| api-areas/subscriptions-read  | p99 ms              |    75.2 (74.9–82.1) |       4.32 (4.23–4.79) |   -94.3% ✅ |
| api-areas/subscriptions-read  | req/s               |       190 (188–191) |       3702 (3605–3731) | +1851.4% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB        |       563 (559–566) |          556 (556–556) |    -1.3% ✅ |
| api-areas/subscriptions-read  | CPU ms/req          |    5.38 (5.34–5.42) |       1.84 (1.84–1.85) |   -65.8% ✅ |
| api-areas/subscriptions-write | p50 ms              |                0.80 |       0.33 (0.33–0.34) |   -58.8% ✅ |
| api-areas/subscriptions-write | p90 ms              |                1.55 |       0.51 (0.50–0.51) |   -67.1% ✅ |
| api-areas/subscriptions-write | p99 ms              |    21.6 (21.5–21.7) |       17.9 (16.6–17.9) |   -17.5% ✅ |
| api-areas/subscriptions-write | req/s               |    5469 (5466–5516) |    10361 (10259–10718) |   +89.5% ✅ |
| api-areas/subscriptions-write | RSS peak MiB        |                 566 |          556 (556–556) |    -1.7% ✅ |
| api-areas/subscriptions-write | CPU ms/req          |                0.16 |                   0.15 |    -6.3% ✅ |
| api-areas/feed-click          | p50 ms              |    1.11 (1.10–1.11) |       0.35 (0.35–0.36) |   -68.5% ✅ |
| api-areas/feed-click          | p90 ms              |    2.22 (2.21–2.23) |       0.58 (0.58–0.63) |   -73.9% ✅ |
| api-areas/feed-click          | p99 ms              |    14.1 (13.8–14.1) |       9.14 (8.92–9.21) |   -34.9% ✅ |
| api-areas/feed-click          | req/s               |    4550 (4550–4583) |    12468 (11973–12514) |  +174.0% ✅ |
| api-areas/feed-click          | RSS peak MiB        |                 566 |          556 (556–556) |    -1.7% ✅ |
| api-areas/feed-click          | CPU ms/req          |    0.21 (0.20–0.21) |                   0.13 |   -38.1% ✅ |
| api-areas/library-read        | p50 ms              |    14.6 (14.5–14.9) |       2.51 (2.48–2.69) |   -82.8% ✅ |
| api-areas/library-read        | p90 ms              |    27.4 (27.0–27.9) |       5.07 (4.95–5.24) |   -81.5% ✅ |
| api-areas/library-read        | p99 ms              |    31.2 (30.8–32.6) |       12.9 (12.8–13.0) |   -58.6% ✅ |
| api-areas/library-read        | req/s               |       488 (475–494) |       2403 (2331–2423) |  +392.4% ✅ |
| api-areas/library-read        | RSS peak MiB        |                 566 |          557 (557–557) |    -1.7% ✅ |
| api-areas/library-read        | CPU ms/req          |    2.14 (2.09–2.18) |       2.50 (2.46–2.65) |   +16.8% ❌ |
| api-areas/library-write       | p50 ms              |    1.31 (1.30–1.33) |       0.41 (0.41–0.43) |   -68.7% ✅ |
| api-areas/library-write       | p90 ms              |    2.60 (2.59–2.65) |       0.63 (0.63–0.66) |   -75.8% ✅ |
| api-areas/library-write       | p99 ms              |    6.58 (6.30–6.60) |       2.54 (2.53–2.56) |   -61.4% ✅ |
| api-areas/library-write       | req/s               |    4692 (4610–4729) |    16579 (15920–16603) |  +253.4% ✅ |
| api-areas/library-write       | RSS peak MiB        |                 566 |          557 (557–557) |    -1.7% ✅ |
| api-areas/library-write       | CPU ms/req          |    0.22 (0.22–0.23) |       0.14 (0.14–0.15) |   -36.4% ✅ |
| api-areas/library-progress    | p50 ms              |    1.35 (1.34–1.35) |       0.38 (0.38–0.40) |   -71.9% ✅ |
| api-areas/library-progress    | p90 ms              |    2.65 (2.64–2.65) |       0.53 (0.53–0.57) |   -80.0% ✅ |
| api-areas/library-progress    | p99 ms              |    3.86 (3.78–3.92) |       0.79 (0.78–0.87) |   -79.5% ✅ |
| api-areas/library-progress    | req/s               |    4980 (4959–5050) |    20165 (19027–20180) |  +304.9% ✅ |
| api-areas/library-progress    | RSS peak MiB        |       567 (567–567) |          560 (560–560) |    -1.2% ✅ |
| api-areas/library-progress    | CPU ms/req          |                0.22 |       0.20 (0.20–0.21) |    -9.1% ✅ |
| api-areas/account-read        | p50 ms              |    0.72 (0.72–0.73) |       0.25 (0.25–0.26) |   -65.3% ✅ |
| api-areas/account-read        | p90 ms              |    1.39 (1.38–1.40) |       0.37 (0.37–0.38) |   -73.4% ✅ |
| api-areas/account-read        | p99 ms              |    2.44 (2.44–2.45) |       0.52 (0.52–0.59) |   -78.7% ✅ |
| api-areas/account-read        | req/s               |    9313 (9285–9417) |    29405 (29295–30073) |  +215.7% ✅ |
| api-areas/account-read        | RSS peak MiB        |                 583 |          561 (561–561) |    -3.7% ✅ |
| api-areas/account-read        | CPU ms/req          |                0.12 |       0.15 (0.14–0.15) |   +25.0% ❌ |
| api-areas/account-write       | p50 ms              |    1.03 (1.02–1.04) |       0.80 (0.79–0.81) |   -22.3% ✅ |
| api-areas/account-write       | p90 ms              |    2.00 (1.97–2.02) |       1.01 (1.01–1.06) |   -49.5% ✅ |
| api-areas/account-write       | p99 ms              |    3.77 (3.70–3.88) |       2.29 (2.29–2.38) |   -39.3% ✅ |
| api-areas/account-write       | req/s               |    6421 (6301–6496) |       9858 (9558–9878) |   +53.5% ✅ |
| api-areas/account-write       | RSS peak MiB        |       587 (585–587) |                    564 |    -3.9% ✅ |
| api-areas/account-write       | CPU ms/req          |    0.17 (0.17–0.18) |       0.33 (0.33–0.34) |   +94.1% ❌ |
| api-areas/account-refresh     | p50 ms              |                0.53 |                   0.18 |   -66.0% ✅ |
| api-areas/account-refresh     | p90 ms              |    1.02 (1.01–1.02) |                   0.25 |   -75.5% ✅ |
| api-areas/account-refresh     | p99 ms              |    1.80 (1.68–1.88) |                   0.33 |   -81.7% ✅ |
| api-areas/account-refresh     | req/s               | 12737 (12643–12749) |    42178 (41999–42342) |  +231.1% ✅ |
| api-areas/account-refresh     | RSS peak MiB        |                 587 |                    564 |    -3.9% ✅ |
| api-areas/account-refresh     | CPU ms/req          |                0.09 |                   0.07 |   -22.2% ✅ |
| api-areas/account-refresh     | non-2xx             | 76419 (75861–76492) | 253064 (251997–254052) |  +231.2% ❌ |
| api-areas/imports-status      | p50 ms              |                0.67 |       0.24 (0.24–0.25) |   -64.2% ✅ |
| api-areas/imports-status      | p90 ms              |    1.28 (1.28–1.29) |       0.34 (0.33–0.34) |   -73.4% ✅ |
| api-areas/imports-status      | p99 ms              |    2.51 (2.48–2.53) |       0.73 (0.70–0.76) |   -70.9% ✅ |
| api-areas/imports-status      | req/s               |    9332 (9268–9379) |    30112 (29831–31173) |  +222.7% ✅ |
| api-areas/imports-status      | RSS peak MiB        |       590 (587–590) |                    564 |    -4.5% ✅ |
| api-areas/imports-status      | CPU ms/req          |                0.12 |       0.14 (0.14–0.15) |   +16.7% ❌ |
| api-areas/imports             | p50 ms              |    12.6 (12.4–12.6) |       9.28 (8.86–9.36) |   -26.2% ✅ |
| api-areas/imports             | p90 ms              |    19.0 (18.1–19.1) |       21.4 (21.4–21.7) |   +12.6% ❌ |
| api-areas/imports             | p99 ms              |    66.4 (59.5–67.9) |       27.3 (26.8–27.5) |   -58.9% ✅ |
| api-areas/imports             | req/s               |       330 (323–335) |          408 (404–410) |   +23.6% ✅ |
| api-areas/imports             | RSS peak MiB        |       629 (612–635) |          591 (588–594) |    -6.0% ✅ |
| api-areas/imports             | CPU ms/req          |    3.25 (3.13–3.32) |       3.19 (3.18–3.22) |     -1.8% ~ |
| api-areas/invidious-read      | p50 ms              |    21.4 (21.2–21.5) |       5.34 (5.33–5.41) |   -75.0% ✅ |
| api-areas/invidious-read      | p90 ms              |    42.2 (41.4–42.2) |       10.5 (10.3–10.8) |   -75.2% ✅ |
| api-areas/invidious-read      | p99 ms              |    60.5 (59.7–60.9) |       15.2 (15.0–15.5) |   -74.9% ✅ |
| api-areas/invidious-read      | req/s               |       306 (306–309) |       1832 (1733–1853) |  +498.8% ✅ |
| api-areas/invidious-read      | RSS peak MiB        |       650 (649–658) |          659 (658–659) |    +1.3% ❌ |
| api-areas/invidious-read      | CPU ms/req          |    3.48 (3.46–3.52) |       3.96 (3.95–3.99) |   +13.8% ❌ |
| api-areas/invidious-write     | p50 ms              |    1.78 (1.77–1.82) |       0.53 (0.53–0.55) |   -70.2% ✅ |
| api-areas/invidious-write     | p90 ms              |    3.55 (3.51–3.60) |       0.79 (0.79–0.86) |   -77.7% ✅ |
| api-areas/invidious-write     | p99 ms              |    7.08 (7.05–7.31) |       2.69 (2.65–2.74) |   -62.0% ✅ |
| api-areas/invidious-write     | req/s               |    3594 (3503–3620) |    12812 (12193–12832) |  +256.5% ✅ |
| api-areas/invidious-write     | RSS peak MiB        |                 658 |          657 (657–657) |    -0.1% ✅ |
| api-areas/invidious-write     | CPU ms/req          |    0.29 (0.29–0.31) |       0.27 (0.27–0.28) |    -6.9% ✅ |
| media/ceiling-8mib            | p50 ms              |    14.1 (14.0–14.3) |       14.0 (14.0–14.0) |     -0.4% ~ |
| media/ceiling-8mib            | p90 ms              |    27.3 (26.7–27.9) |       27.6 (27.6–27.6) |     +1.3% ~ |
| media/ceiling-8mib            | p99 ms              |    31.2 (29.1–34.0) |       30.1 (28.9–31.4) |     -3.5% ~ |
| media/ceiling-8mib            | req/s               |       498 (484–506) |          500 (497–500) |     +0.5% ~ |
| media/ceiling-8mib            | MiB/s               |    3980 (3875–4046) |       4001 (3973–4001) |     +0.5% ~ |
| media/ceiling-8mib            | TTFB p50 ms         |    11.8 (11.7–11.9) |       11.7 (11.7–11.7) |     -0.6% ~ |
| media/ceiling-8mib            | TTFB p99 ms         |    26.6 (26.4–29.7) |       26.4 (26.3–27.2) |     -0.7% ~ |
| media/ceiling-8mib            | RSS peak MiB        |       658 (658–658) |                    657 |    -0.1% ✅ |
| media/ceiling-8mib            | CPU ms/req          |    0.02 (0.01–0.06) |       0.01 (0.01–0.04) |    -50.0% ~ |
| media/proxy-8mib              | p50 ms              |    36.4 (36.1–36.5) |       16.3 (16.2–17.3) |   -55.3% ✅ |
| media/proxy-8mib              | p90 ms              |    42.4 (42.1–42.6) |       29.6 (29.6–30.7) |   -30.1% ✅ |
| media/proxy-8mib              | p99 ms              |    51.3 (50.9–56.2) |       33.3 (33.1–38.6) |   -35.1% ✅ |
| media/proxy-8mib              | req/s               |       216 (215–220) |          415 (396–417) |   +92.0% ✅ |
| media/proxy-8mib              | MiB/s               |    1731 (1718–1756) |       3323 (3166–3337) |   +92.0% ✅ |
| media/proxy-8mib              | TTFB p50 ms         |    27.9 (27.9–28.4) |       11.9 (11.8–12.5) |   -57.5% ✅ |
| media/proxy-8mib              | TTFB p99 ms         |    38.6 (38.2–40.2) |       28.9 (28.8–33.2) |   -25.3% ✅ |
| media/proxy-8mib              | RSS peak MiB        |       884 (884–884) |          661 (660–663) |   -25.3% ✅ |
| media/proxy-8mib              | CPU ms/req          |    5.16 (5.03–5.16) |       4.31 (4.27–4.48) |   -16.5% ✅ |
| media/videoplayback-8mib      | p50 ms              |    35.9 (35.9–36.1) |       16.5 (16.3–17.0) |   -54.1% ✅ |
| media/videoplayback-8mib      | p90 ms              |    41.1 (39.8–41.2) |       29.9 (29.6–30.6) |   -27.2% ✅ |
| media/videoplayback-8mib      | p99 ms              |    49.5 (48.7–50.1) |       34.6 (33.2–37.7) |   -30.1% ✅ |
| media/videoplayback-8mib      | req/s               |       220 (219–221) |          411 (399–416) |   +86.6% ✅ |
| media/videoplayback-8mib      | MiB/s               |    1762 (1751–1765) |       3288 (3195–3324) |   +86.6% ✅ |
| media/videoplayback-8mib      | TTFB p50 ms         |    28.1 (28.0–28.2) |       12.0 (11.9–12.4) |   -57.3% ✅ |
| media/videoplayback-8mib      | TTFB p99 ms         |    38.0 (37.7–38.0) |       30.1 (28.8–32.6) |   -20.7% ✅ |
| media/videoplayback-8mib      | RSS peak MiB        |                 885 |          663 (663–663) |   -25.1% ✅ |
| media/videoplayback-8mib      | CPU ms/req          |    5.01 (5.00–5.07) |       4.19 (4.19–4.29) |   -16.4% ✅ |
| media/proxy-ttfb              | p50 ms              |                0.30 |                   0.13 |   -56.7% ✅ |
| media/proxy-ttfb              | p90 ms              |    0.35 (0.34–0.38) |       0.16 (0.15–0.16) |   -54.3% ✅ |
| media/proxy-ttfb              | p99 ms              |    0.69 (0.68–0.73) |       0.34 (0.33–0.34) |   -50.7% ✅ |
| media/proxy-ttfb              | req/s               |    3010 (2949–3039) |       7071 (7051–7098) |  +134.9% ✅ |
| media/proxy-ttfb              | MiB/s               |       188 (184–190) |          442 (441–444) |  +134.9% ✅ |
| media/proxy-ttfb              | TTFB p50 ms         |                0.30 |                   0.13 |   -56.7% ✅ |
| media/proxy-ttfb              | TTFB p99 ms         |    0.68 (0.67–0.72) |       0.33 (0.32–0.33) |   -51.5% ✅ |
| media/proxy-ttfb              | RSS peak MiB        |       886 (886–886) |          663 (663–663) |   -25.2% ✅ |
| media/proxy-ttfb              | CPU ms/req          |    0.25 (0.24–0.25) |                   0.05 |   -80.0% ✅ |
| images/vi                     | p50 ms              |    0.94 (0.92–0.94) |       0.26 (0.25–0.26) |   -72.3% ✅ |
| images/vi                     | p90 ms              |    1.12 (1.11–1.16) |       0.39 (0.37–0.40) |   -65.2% ✅ |
| images/vi                     | p99 ms              |    3.33 (3.23–3.34) |       0.69 (0.63–0.69) |   -79.3% ✅ |
| images/vi                     | req/s               |    7976 (7865–8101) |    28505 (28285–29601) |  +257.4% ✅ |
| images/vi                     | MiB/s               |       346 (341–351) |       1205 (1197–1252) |  +248.5% ✅ |
| images/vi                     | RSS peak MiB        |       886 (886–886) |          664 (664–664) |   -25.1% ✅ |
| images/vi                     | CPU ms/req          |                0.17 |                   0.07 |   -58.8% ✅ |
| images/transform-cold         | p50 ms              |    15.2 (15.1–15.3) |       12.3 (12.2–12.3) |   -19.1% ✅ |
| images/transform-cold         | p90 ms              |    16.8 (16.5–16.9) |       12.9 (12.8–13.2) |   -23.2% ✅ |
| images/transform-cold         | p99 ms              |    19.1 (18.3–20.2) |       15.4 (14.7–17.2) |   -19.4% ✅ |
| images/transform-cold         | req/s               |       259 (258–262) |          322 (319–325) |   +24.0% ✅ |
| images/transform-cold         | RSS peak MiB        |       950 (950–954) |          684 (684–685) |   -28.0% ✅ |
| images/transform-cold         | CPU ms/req          |    16.6 (16.5–16.8) |       15.6 (15.4–15.8) |    -6.1% ✅ |
| images/transform-warm         | p50 ms              |    0.66 (0.66–0.68) |       0.19 (0.19–0.20) |   -71.2% ✅ |
| images/transform-warm         | p90 ms              |    1.20 (1.18–1.21) |       0.26 (0.26–0.28) |   -78.3% ✅ |
| images/transform-warm         | p99 ms              |    2.96 (2.95–2.98) |       0.36 (0.36–0.44) |   -87.8% ✅ |
| images/transform-warm         | req/s               |    9399 (9386–9573) |    39990 (38054–40186) |  +325.5% ✅ |
| images/transform-warm         | RSS peak MiB        |       973 (973–973) |          700 (700–700) |   -28.1% ✅ |
| images/transform-warm         | CPU ms/req          |                0.15 |                   0.09 |   -40.0% ✅ |
| maintenance/history-page      | p50 ms              |    8.75 (8.62–8.76) |       8.98 (8.93–9.24) |    +2.6% ❌ |
| maintenance/history-page      | p90 ms              |    11.6 (11.4–11.7) |       11.6 (11.5–11.7) |     +0.1% ~ |
| maintenance/history-page      | p99 ms              |    13.3 (12.6–16.0) |       13.6 (13.3–14.3) |     +2.9% ~ |
| maintenance/history-page      | req/s               |      169 (22.5–172) |          208 (206–211) |   +22.8% ✅ |
| maintenance/history-page      | RSS peak MiB        |    1057 (1057–1057) |          685 (679–701) |   -35.2% ✅ |
| maintenance/history-page      | CPU ms/req          |    6.19 (6.15–50.9) |       6.67 (6.59–6.89) |     +7.8% ~ |
| maintenance/history-page      | p99 during jobs ms  |   2425 (2422–16742) |       14.5 (13.5–16.1) |   -99.4% ✅ |
| maintenance/history-page      | max during jobs ms  |   2425 (2422–16742) |       23.0 (22.8–25.4) |   -99.1% ✅ |
| maintenance/history-page      | p99 outside jobs ms |    13.0 (12.5–14.0) |       13.0 (12.5–13.8) |     -0.2% ~ |
| maintenance/history-page      | cache-prune ms      |   82.3 (72.6–16747) |          327 (327–544) |   +297.2% ~ |
| maintenance/history-page      | db-maintenance ms   |    2419 (2405–2495) |       2980 (2960–3260) |   +23.2% ❌ |
