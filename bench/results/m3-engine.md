## m3-ts (ts) → m3-engine (engine)

- a: 4195fb205e+dirty on rust-experiment, 2026-12-12T08:58:28.706Z, Apple M1, load 5.14 4.43 3.87
- b: 4195fb205e+dirty on rust-experiment, 2026-12-12T09:10:23.514Z, Apple M1, load 4.06 4.04 3.84
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                          | metric              |                   a |                      b |           Δ |
| ----------------------------- | ------------------- | ------------------: | ---------------------: | ----------: |
| pages/home                    | p50 ms              |    1.38 (1.37–1.51) |       1.50 (1.50–1.52) |     +8.7% ~ |
| pages/home                    | p90 ms              |    1.63 (1.52–1.93) |       1.76 (1.70–1.85) |     +8.0% ~ |
| pages/home                    | p99 ms              |    3.10 (3.03–3.35) |       3.09 (3.00–3.13) |     -0.3% ~ |
| pages/home                    | req/s               |       671 (622–693) |          623 (614–637) |     -7.1% ~ |
| pages/home                    | RSS peak MiB        |       404 (375–405) |          441 (411–447) |    +9.3% ❌ |
| pages/home                    | CPU ms/req          |    1.54 (1.37–1.63) |       1.66 (1.51–1.66) |     +7.8% ~ |
| pages/watch                   | p50 ms              |    2.07 (2.06–2.08) |       2.17 (2.16–2.18) |    +4.8% ❌ |
| pages/watch                   | p90 ms              |    2.29 (2.26–2.56) |       2.52 (2.48–2.67) |    +10.0% ~ |
| pages/watch                   | p99 ms              |    7.40 (6.06–8.47) |       7.34 (6.10–8.58) |     -0.8% ~ |
| pages/watch                   | req/s               |       455 (439–459) |          429 (423–437) |    -5.8% ❌ |
| pages/watch                   | RSS peak MiB        |       487 (445–539) |          550 (494–572) |    +12.8% ~ |
| pages/watch                   | CPU ms/req          |    2.19 (2.17–2.38) |       2.34 (2.31–2.45) |     +6.8% ~ |
| pages/history                 | p50 ms              |    4.59 (4.52–4.90) |       4.95 (4.85–5.11) |     +7.8% ~ |
| pages/history                 | p90 ms              |    6.42 (5.40–7.22) |       6.89 (5.78–7.23) |     +7.3% ~ |
| pages/history                 | p99 ms              |    7.97 (7.59–10.4) |       9.01 (7.91–9.66) |    +13.0% ~ |
| pages/history                 | req/s               |       189 (187–203) |          187 (182–193) |     -0.6% ~ |
| pages/history                 | RSS peak MiB        |       562 (559–622) |          604 (598–612) |     +7.5% ~ |
| pages/history                 | CPU ms/req          |    5.45 (5.35–6.35) |       6.17 (6.03–6.39) |    +13.2% ~ |
| pages/latest                  | p50 ms              |    14.1 (13.8–14.3) |       14.1 (14.1–14.5) |     +0.1% ~ |
| pages/latest                  | p90 ms              |    15.8 (15.6–16.1) |       15.8 (15.6–16.3) |     -0.4% ~ |
| pages/latest                  | p99 ms              |    17.4 (16.4–17.7) |       16.9 (16.6–19.1) |     -3.2% ~ |
| pages/latest                  | req/s               |    69.3 (68.2–70.4) |       69.1 (67.7–69.2) |     -0.3% ~ |
| pages/latest                  | RSS peak MiB        |       589 (587–589) |          637 (634–637) |    +8.2% ❌ |
| pages/latest                  | CPU ms/req          |    15.2 (14.6–15.3) |       15.0 (14.9–15.6) |     -1.4% ~ |
| api-json/playlists            | p50 ms              |    1.03 (1.02–1.03) |       0.27 (0.27–0.28) |   -73.8% ✅ |
| api-json/playlists            | p90 ms              |    2.01 (1.99–2.02) |       0.39 (0.38–0.40) |   -80.6% ✅ |
| api-json/playlists            | p99 ms              |    2.89 (2.84–2.89) |       2.48 (2.33–2.61) |   -14.2% ✅ |
| api-json/playlists            | req/s               |    6552 (6544–6686) |    23801 (23518–24067) |  +263.3% ✅ |
| api-json/playlists            | RSS peak MiB        |                 589 |          580 (580–580) |    -1.5% ✅ |
| api-json/playlists            | CPU ms/req          |                0.17 |       0.20 (0.20–0.21) |   +17.6% ❌ |
| api-json/history              | p50 ms              |    18.2 (18.1–18.3) |       1.82 (1.81–1.82) |   -90.0% ✅ |
| api-json/history              | p90 ms              |    35.7 (35.0–35.9) |       3.20 (3.15–3.22) |   -91.0% ✅ |
| api-json/history              | p99 ms              |    38.4 (38.4–38.8) |       9.70 (9.61–9.75) |   -74.7% ✅ |
| api-json/history              | req/s               |       381 (379–385) |       3487 (3437–3492) |  +814.9% ✅ |
| api-json/history              | RSS peak MiB        |       589 (589–589) |          583 (583–583) |    -1.0% ✅ |
| api-json/history              | CPU ms/req          |    2.68 (2.66–2.72) |       1.76 (1.76–1.79) |   -34.3% ✅ |
| api-json/subscriptions        | p50 ms              |    6.12 (6.09–6.12) |       1.07 (1.06–1.07) |   -82.5% ✅ |
| api-json/subscriptions        | p90 ms              |    12.0 (11.9–12.1) |       1.93 (1.92–1.94) |   -83.9% ✅ |
| api-json/subscriptions        | p99 ms              |    14.0 (13.8–14.2) |       4.93 (4.77–4.96) |   -64.7% ✅ |
| api-json/subscriptions        | req/s               |    1106 (1098–1113) |       6080 (6027–6091) |  +449.7% ✅ |
| api-json/subscriptions        | RSS peak MiB        |       591 (591–591) |          586 (586–586) |    -0.8% ✅ |
| api-json/subscriptions        | CPU ms/req          |    0.95 (0.94–0.95) |       1.02 (1.01–1.03) |    +7.4% ❌ |
| api-json/auth-feed            | p50 ms              |    47.2 (46.7–47.7) |       7.67 (7.59–7.75) |   -83.8% ✅ |
| api-json/auth-feed            | p90 ms              |    90.9 (90.9–91.2) |       11.4 (11.4–11.7) |   -87.4% ✅ |
| api-json/auth-feed            | p99 ms              |    100.0 (99.7–103) |       15.2 (14.8–15.3) |   -84.8% ✅ |
| api-json/auth-feed            | req/s               |       150 (148–150) |          974 (964–979) |  +550.4% ✅ |
| api-json/auth-feed            | RSS peak MiB        |                 591 |          593 (593–593) |    +0.2% ❌ |
| api-json/auth-feed            | CPU ms/req          |    6.75 (6.73–6.88) |       7.35 (7.34–7.39) |    +8.9% ❌ |
| api-json/feed                 | p50 ms              |    93.2 (81.2–96.8) |       94.7 (80.7–98.8) |     +1.6% ~ |
| api-json/feed                 | p90 ms              |       163 (140–172) |          137 (113–162) |    -16.0% ~ |
| api-json/feed                 | p99 ms              |       194 (176–201) |          197 (176–207) |     +1.7% ~ |
| api-json/feed                 | req/s               |    78.9 (76.2–91.5) |       78.8 (75.5–91.2) |     -0.1% ~ |
| api-json/feed                 | RSS peak MiB        |       596 (596–596) |                    596 |     -0.0% ~ |
| api-json/feed                 | CPU ms/req          |    7.81 (7.19–8.00) |       7.91 (7.43–8.35) |     +1.3% ~ |
| api-areas/hidden-read         | p50 ms              |    3.30 (3.25–3.34) |       0.56 (0.55–0.58) |   -83.0% ✅ |
| api-areas/hidden-read         | p90 ms              |    6.31 (6.22–6.33) |       1.00 (0.97–1.05) |   -84.2% ✅ |
| api-areas/hidden-read         | p99 ms              |    8.06 (7.90–8.33) |       3.81 (3.70–3.93) |   -52.7% ✅ |
| api-areas/hidden-read         | req/s               |    2108 (2055–2158) |    11502 (11047–11850) |  +445.8% ✅ |
| api-areas/hidden-read         | RSS peak MiB        |       596 (596–596) |                    597 |    +0.0% ❌ |
| api-areas/hidden-read         | CPU ms/req          |    0.51 (0.48–0.52) |       0.51 (0.50–0.54) |      0.0% ~ |
| api-areas/hidden-write        | p50 ms              |    0.66 (0.65–0.66) |                   0.31 |   -53.0% ✅ |
| api-areas/hidden-write        | p90 ms              |    1.25 (1.23–1.26) |                   0.46 |   -63.2% ✅ |
| api-areas/hidden-write        | p99 ms              |    4.16 (4.14–4.21) |                   1.85 |   -55.5% ✅ |
| api-areas/hidden-write        | req/s               |    9086 (9052–9166) |    22928 (22874–22932) |  +152.3% ✅ |
| api-areas/hidden-write        | RSS peak MiB        |       596 (596–596) |                    597 |    +0.0% ❌ |
| api-areas/hidden-write        | CPU ms/req          |                0.12 |                   0.14 |   +16.7% ❌ |
| api-areas/subscriptions-read  | p50 ms              |    37.0 (36.4–37.2) |       3.41 (3.34–3.50) |   -90.8% ✅ |
| api-areas/subscriptions-read  | p90 ms              |    72.1 (70.9–72.8) |       5.65 (5.46–5.70) |   -92.2% ✅ |
| api-areas/subscriptions-read  | p99 ms              |    75.1 (74.6–78.0) |       6.92 (6.87–7.13) |   -90.8% ✅ |
| api-areas/subscriptions-read  | req/s               |       190 (189–193) |       2155 (2089–2156) | +1033.4% ✅ |
| api-areas/subscriptions-read  | RSS peak MiB        |       600 (600–600) |          598 (598–598) |    -0.3% ✅ |
| api-areas/subscriptions-read  | CPU ms/req          |    5.35 (5.30–5.39) |       3.33 (3.32–3.35) |   -37.8% ✅ |
| api-areas/subscriptions-write | p50 ms              |    0.80 (0.79–0.80) |                   0.35 |   -56.3% ✅ |
| api-areas/subscriptions-write | p90 ms              |    1.54 (1.51–1.56) |       0.53 (0.53–0.54) |   -65.6% ✅ |
| api-areas/subscriptions-write | p99 ms              |    22.3 (22.1–22.5) |       20.1 (18.6–20.2) |   -10.0% ✅ |
| api-areas/subscriptions-write | req/s               |    5444 (5413–5472) |       9526 (9400–9900) |   +75.0% ✅ |
| api-areas/subscriptions-write | RSS peak MiB        |       600 (600–600) |                    598 |    -0.3% ✅ |
| api-areas/subscriptions-write | CPU ms/req          |                0.16 |                   0.16 |      0.0% ~ |
| api-areas/feed-click          | p50 ms              |    1.08 (1.08–1.10) |       0.38 (0.38–0.39) |   -64.8% ✅ |
| api-areas/feed-click          | p90 ms              |    2.18 (2.15–2.21) |       0.62 (0.62–0.64) |   -71.6% ✅ |
| api-areas/feed-click          | p99 ms              |    13.9 (13.7–14.0) |       9.00 (8.90–10.4) |   -35.2% ✅ |
| api-areas/feed-click          | req/s               |    4615 (4587–4708) |    11623 (11212–11936) |  +151.9% ✅ |
| api-areas/feed-click          | RSS peak MiB        |                 600 |          598 (598–598) |    -0.3% ✅ |
| api-areas/feed-click          | CPU ms/req          |    0.20 (0.20–0.21) |       0.14 (0.14–0.15) |   -30.0% ✅ |
| api-areas/library-read        | p50 ms              |    14.4 (14.4–14.7) |                   2.42 |   -83.3% ✅ |
| api-areas/library-read        | p90 ms              |    27.2 (27.1–27.5) |       4.87 (4.87–4.90) |   -82.1% ✅ |
| api-areas/library-read        | p99 ms              |    30.7 (30.6–31.0) |       12.7 (12.4–12.8) |   -58.8% ✅ |
| api-areas/library-read        | req/s               |       492 (488–493) |       2486 (2481–2498) |  +405.0% ✅ |
| api-areas/library-read        | RSS peak MiB        |                 600 |          599 (599–599) |    -0.2% ✅ |
| api-areas/library-read        | CPU ms/req          |    2.09 (2.07–2.13) |       2.44 (2.44–2.46) |   +16.7% ❌ |
| api-areas/library-write       | p50 ms              |    1.26 (1.25–1.28) |       0.43 (0.42–0.44) |   -65.9% ✅ |
| api-areas/library-write       | p90 ms              |    2.48 (2.46–2.51) |       0.65 (0.65–0.70) |   -73.8% ✅ |
| api-areas/library-write       | p99 ms              |    5.53 (5.52–5.57) |       2.04 (2.03–2.05) |   -63.1% ✅ |
| api-areas/library-write       | req/s               |    4982 (4869–5038) |    16614 (16060–16887) |  +233.5% ✅ |
| api-areas/library-write       | RSS peak MiB        |       600 (600–600) |          599 (599–599) |    -0.1% ✅ |
| api-areas/library-write       | CPU ms/req          |    0.21 (0.21–0.22) |       0.18 (0.18–0.19) |   -14.3% ✅ |
| api-areas/library-progress    | p50 ms              |                1.25 |       0.36 (0.35–0.37) |   -71.2% ✅ |
| api-areas/library-progress    | p90 ms              |    2.47 (2.46–2.47) |       0.52 (0.51–0.54) |   -78.9% ✅ |
| api-areas/library-progress    | p99 ms              |    3.50 (3.45–3.57) |       1.26 (1.26–1.27) |   -64.0% ✅ |
| api-areas/library-progress    | req/s               |    5403 (5327–5407) |    20585 (19944–20736) |  +281.0% ✅ |
| api-areas/library-progress    | RSS peak MiB        |                 600 |                    604 |    +0.7% ❌ |
| api-areas/library-progress    | CPU ms/req          |                0.21 |       0.20 (0.20–0.21) |     -4.8% ~ |
| api-areas/account-read        | p50 ms              |    0.72 (0.72–0.73) |                   0.25 |   -65.3% ✅ |
| api-areas/account-read        | p90 ms              |    1.39 (1.38–1.40) |       0.36 (0.36–0.37) |   -74.1% ✅ |
| api-areas/account-read        | p99 ms              |    2.35 (2.32–2.36) |       0.51 (0.51–0.52) |   -78.3% ✅ |
| api-areas/account-read        | req/s               |    9420 (9344–9456) |    29969 (29911–30149) |  +218.2% ✅ |
| api-areas/account-read        | RSS peak MiB        |                 616 |          606 (606–606) |    -1.6% ✅ |
| api-areas/account-read        | CPU ms/req          |                0.12 |                   0.14 |   +16.7% ❌ |
| api-areas/account-write       | p50 ms              |    1.00 (1.00–1.01) |       0.80 (0.79–0.80) |   -20.0% ✅ |
| api-areas/account-write       | p90 ms              |    1.92 (1.91–1.92) |       1.02 (1.00–1.03) |   -46.9% ✅ |
| api-areas/account-write       | p99 ms              |    3.65 (3.63–3.66) |       2.21 (2.19–2.22) |   -39.5% ✅ |
| api-areas/account-write       | req/s               |    6507 (6465–6562) |       9799 (9746–9931) |   +50.6% ✅ |
| api-areas/account-write       | RSS peak MiB        |                 616 |          608 (607–609) |    -1.3% ✅ |
| api-areas/account-write       | CPU ms/req          |                0.17 |       0.35 (0.34–0.35) |  +105.9% ❌ |
| api-areas/account-refresh     | p50 ms              |    0.53 (0.53–0.54) |                   0.15 |   -71.7% ✅ |
| api-areas/account-refresh     | p90 ms              |    1.02 (1.00–1.03) |       0.21 (0.21–0.22) |   -79.4% ✅ |
| api-areas/account-refresh     | p99 ms              |    1.77 (1.56–1.81) |       0.29 (0.28–0.30) |   -83.6% ✅ |
| api-areas/account-refresh     | req/s               | 12771 (12663–12916) |    51759 (50251–52250) |  +305.3% ✅ |
| api-areas/account-refresh     | RSS peak MiB        |                 616 |                    609 |    -1.1% ✅ |
| api-areas/account-refresh     | CPU ms/req          |    0.09 (0.08–0.09) |       0.05 (0.05–0.06) |   -44.4% ✅ |
| api-areas/account-refresh     | non-2xx             | 76627 (75976–77499) | 310555 (301504–313500) |  +305.3% ❌ |
| api-areas/imports-status      | p50 ms              |    0.67 (0.66–0.67) |                   0.24 |   -64.2% ✅ |
| api-areas/imports-status      | p90 ms              |    1.28 (1.27–1.28) |                   0.33 |   -74.2% ✅ |
| api-areas/imports-status      | p99 ms              |    2.41 (2.41–2.43) |       0.84 (0.81–0.87) |   -65.1% ✅ |
| api-areas/imports-status      | req/s               |    9432 (9412–9486) |    30368 (30296–30443) |  +222.0% ✅ |
| api-areas/imports-status      | RSS peak MiB        |       616 (616–616) |          609 (609–609) |    -1.1% ✅ |
| api-areas/imports-status      | CPU ms/req          |                0.12 |                   0.14 |   +16.7% ❌ |
| api-areas/imports             | p50 ms              |    12.3 (12.1–12.4) |       8.96 (8.73–9.20) |   -27.2% ✅ |
| api-areas/imports             | p90 ms              |    17.6 (17.2–18.0) |       20.6 (20.3–20.7) |   +17.5% ❌ |
| api-areas/imports             | p99 ms              |    54.9 (51.8–60.4) |       25.7 (25.7–26.5) |   -53.1% ✅ |
| api-areas/imports             | req/s               |       353 (343–357) |          424 (421–428) |   +20.1% ✅ |
| api-areas/imports             | RSS peak MiB        |       649 (643–661) |          626 (624–628) |    -3.5% ✅ |
| api-areas/imports             | CPU ms/req          |    3.01 (2.99–3.16) |       3.02 (2.96–3.06) |     +0.3% ~ |
| api-areas/invidious-read      | p50 ms              |    22.0 (21.4–22.1) |                   5.38 |   -75.5% ✅ |
| api-areas/invidious-read      | p90 ms              |    42.2 (41.9–42.7) |       10.5 (10.4–10.5) |   -75.2% ✅ |
| api-areas/invidious-read      | p99 ms              |    60.7 (60.6–61.7) |       14.8 (14.8–14.8) |   -75.6% ✅ |
| api-areas/invidious-read      | req/s               |       303 (300–305) |       1814 (1810–1816) |  +498.1% ✅ |
| api-areas/invidious-read      | RSS peak MiB        |       678 (674–680) |          694 (692–694) |    +2.3% ❌ |
| api-areas/invidious-read      | CPU ms/req          |    3.50 (3.48–3.58) |       3.97 (3.95–3.97) |   +13.4% ❌ |
| api-areas/invidious-write     | p50 ms              |    1.82 (1.77–1.83) |       0.52 (0.51–0.52) |   -71.4% ✅ |
| api-areas/invidious-write     | p90 ms              |    3.59 (3.50–3.61) |       0.81 (0.78–0.81) |   -77.4% ✅ |
| api-areas/invidious-write     | p99 ms              |    6.73 (6.56–6.76) |       2.53 (2.49–2.60) |   -62.4% ✅ |
| api-areas/invidious-write     | req/s               |    3588 (3524–3639) |    12864 (12743–13133) |  +258.5% ✅ |
| api-areas/invidious-write     | RSS peak MiB        |       692 (680–704) |          692 (692–692) |     +0.0% ~ |
| api-areas/invidious-write     | CPU ms/req          |    0.29 (0.29–0.30) |       0.26 (0.25–0.26) |   -10.3% ✅ |
| media/ceiling-8mib            | p50 ms              |    13.4 (13.0–13.6) |       13.6 (13.0–14.5) |     +1.6% ~ |
| media/ceiling-8mib            | p90 ms              |    24.3 (23.5–24.4) |       24.9 (24.1–28.2) |     +2.3% ~ |
| media/ceiling-8mib            | p99 ms              |    29.0 (28.9–29.2) |       30.1 (29.6–30.7) |    +3.9% ❌ |
| media/ceiling-8mib            | req/s               |       525 (523–533) |          517 (489–526) |     -1.4% ~ |
| media/ceiling-8mib            | MiB/s               |    4199 (4185–4266) |       4138 (3914–4208) |     -1.5% ~ |
| media/ceiling-8mib            | TTFB p50 ms         |    10.4 (9.89–10.8) |       10.7 (10.0–12.1) |     +2.5% ~ |
| media/ceiling-8mib            | TTFB p99 ms         |    26.3 (26.3–26.5) |       27.3 (26.0–27.5) |     +3.7% ~ |
| media/ceiling-8mib            | RSS peak MiB        |                 704 |                    692 |    -1.7% ✅ |
| media/ceiling-8mib            | CPU ms/req          |    0.04 (0.01–0.06) |       0.00 (0.00–0.01) |   -100.0% ~ |
| media/proxy-8mib              | p50 ms              |    34.9 (34.7–35.3) |       16.7 (16.6–16.9) |   -52.2% ✅ |
| media/proxy-8mib              | p90 ms              |    40.1 (39.8–40.7) |       29.7 (29.7–30.1) |   -25.9% ✅ |
| media/proxy-8mib              | p99 ms              |    49.4 (47.6–50.1) |       33.4 (33.0–35.3) |   -32.4% ✅ |
| media/proxy-8mib              | req/s               |       226 (224–228) |          413 (408–415) |   +82.8% ✅ |
| media/proxy-8mib              | MiB/s               |    1809 (1791–1820) |       3306 (3261–3319) |   +82.7% ✅ |
| media/proxy-8mib              | TTFB p50 ms         |    27.2 (26.8–27.4) |       12.2 (12.1–12.3) |   -55.2% ✅ |
| media/proxy-8mib              | TTFB p99 ms         |    39.1 (38.4–39.4) |       29.1 (28.4–29.9) |   -25.6% ✅ |
| media/proxy-8mib              | RSS peak MiB        |       970 (970–970) |                    695 |   -28.4% ✅ |
| media/proxy-8mib              | CPU ms/req          |    4.91 (4.83–4.99) |       3.87 (3.86–4.13) |   -21.2% ✅ |
| media/videoplayback-8mib      | p50 ms              |    34.6 (34.5–34.6) |       16.9 (16.6–17.1) |   -51.1% ✅ |
| media/videoplayback-8mib      | p90 ms              |    39.7 (38.3–41.4) |       30.3 (29.7–30.4) |   -23.8% ✅ |
| media/videoplayback-8mib      | p99 ms              |    48.8 (45.8–49.9) |       34.0 (33.5–35.7) |   -30.2% ✅ |
| media/videoplayback-8mib      | req/s               |       227 (227–228) |          406 (403–415) |   +78.8% ✅ |
| media/videoplayback-8mib      | MiB/s               |    1817 (1815–1825) |       3248 (3227–3318) |   +78.8% ✅ |
| media/videoplayback-8mib      | TTFB p50 ms         |    27.1 (26.9–27.1) |       12.2 (12.1–12.3) |   -55.0% ✅ |
| media/videoplayback-8mib      | TTFB p99 ms         |    38.4 (38.2–38.5) |       29.4 (29.2–30.4) |   -23.5% ✅ |
| media/videoplayback-8mib      | RSS peak MiB        |       970 (970–970) |          695 (695–695) |   -28.4% ✅ |
| media/videoplayback-8mib      | CPU ms/req          |    4.89 (4.84–4.89) |       4.01 (3.98–4.20) |   -18.0% ✅ |
| media/proxy-ttfb              | p50 ms              |                0.30 |                   0.13 |   -56.7% ✅ |
| media/proxy-ttfb              | p90 ms              |    0.34 (0.33–0.36) |       0.15 (0.15–0.16) |   -55.9% ✅ |
| media/proxy-ttfb              | p99 ms              |    0.64 (0.63–0.65) |       0.32 (0.31–0.33) |   -50.0% ✅ |
| media/proxy-ttfb              | req/s               |    3067 (3018–3085) |       7171 (7077–7197) |  +133.8% ✅ |
| media/proxy-ttfb              | MiB/s               |       192 (189–193) |          448 (442–450) |  +133.8% ✅ |
| media/proxy-ttfb              | TTFB p50 ms         |                0.30 |                   0.13 |   -56.7% ✅ |
| media/proxy-ttfb              | TTFB p99 ms         |    0.62 (0.62–0.64) |       0.31 (0.30–0.32) |   -50.0% ✅ |
| media/proxy-ttfb              | RSS peak MiB        |       970 (970–970) |                    695 |   -28.4% ✅ |
| media/proxy-ttfb              | CPU ms/req          |    0.25 (0.24–0.25) |       0.05 (0.05–0.06) |   -80.0% ✅ |
| images/vi                     | p50 ms              |    0.94 (0.94–0.95) |       0.26 (0.25–0.26) |   -72.3% ✅ |
| images/vi                     | p90 ms              |    1.15 (1.13–1.18) |       0.38 (0.37–0.38) |   -67.0% ✅ |
| images/vi                     | p99 ms              |    3.23 (3.19–3.23) |       0.65 (0.64–0.66) |   -79.9% ✅ |
| images/vi                     | req/s               |    7979 (7802–8001) |    29153 (28906–29437) |  +265.4% ✅ |
| images/vi                     | MiB/s               |       346 (338–347) |       1235 (1223–1247) |  +257.2% ✅ |
| images/vi                     | RSS peak MiB        |    1003 (1002–1003) |          696 (696–696) |   -30.6% ✅ |
| images/vi                     | CPU ms/req          |                0.17 |                   0.07 |   -58.8% ✅ |
| images/transform-cold         | p50 ms              |    15.2 (15.2–15.3) |       12.5 (12.4–12.6) |   -18.1% ✅ |
| images/transform-cold         | p90 ms              |    16.5 (16.5–17.1) |       13.4 (13.0–13.7) |   -18.6% ✅ |
| images/transform-cold         | p99 ms              |    18.9 (18.2–19.6) |       16.7 (14.7–17.6) |   -11.4% ✅ |
| images/transform-cold         | req/s               |       259 (256–260) |          316 (311–320) |   +21.6% ✅ |
| images/transform-cold         | RSS peak MiB        |                1066 |          714 (714–715) |   -33.0% ✅ |
| images/transform-cold         | CPU ms/req          |    16.6 (16.5–16.8) |       15.7 (15.7–15.8) |    -5.3% ✅ |
| images/transform-warm         | p50 ms              |    0.70 (0.68–0.71) |                   0.19 |   -72.9% ✅ |
| images/transform-warm         | p90 ms              |    1.15 (1.14–1.16) |                   0.27 |   -76.5% ✅ |
| images/transform-warm         | p99 ms              |    2.77 (2.71–2.81) |       0.37 (0.37–0.38) |   -86.6% ✅ |
| images/transform-warm         | req/s               |    9739 (9668–9820) |    39323 (39223–39359) |  +303.8% ✅ |
| images/transform-warm         | RSS peak MiB        |                1082 |          734 (734–734) |   -32.2% ✅ |
| images/transform-warm         | CPU ms/req          |    0.15 (0.14–0.15) |                   0.09 |   -40.0% ✅ |
| maintenance/history-page      | p50 ms              |    8.59 (8.52–8.62) |       9.22 (9.19–9.47) |    +7.3% ❌ |
| maintenance/history-page      | p90 ms              |    11.1 (10.9–11.2) |       11.5 (11.4–11.8) |    +3.6% ❌ |
| maintenance/history-page      | p99 ms              |    12.7 (12.2–13.9) |       13.1 (13.0–13.4) |     +2.5% ~ |
| maintenance/history-page      | req/s               |    60.0 (16.8–61.7) |          209 (202–210) |  +248.2% ✅ |
| maintenance/history-page      | RSS peak MiB        |    1166 (1166–1166) |          721 (719–737) |   -38.2% ✅ |
| maintenance/history-page      | CPU ms/req          |    17.1 (16.5–65.5) |       7.83 (7.79–8.15) |   -54.1% ✅ |
| maintenance/history-page      | p99 during jobs ms  |   6336 (6310–24124) |       13.2 (13.1–13.7) |   -99.8% ✅ |
| maintenance/history-page      | max during jobs ms  |   6336 (6310–24124) |       20.4 (20.0–20.5) |   -99.7% ✅ |
| maintenance/history-page      | p99 outside jobs ms |    12.3 (12.0–13.5) |       12.4 (12.1–12.5) |     +0.9% ~ |
| maintenance/history-page      | cache-prune ms      |   6332 (6305–24126) |       7338 (7183–7340) |    +15.9% ~ |
| maintenance/history-page      | db-maintenance ms   |    2336 (2330–2422) |       2322 (2321–2590) |     -0.6% ~ |
