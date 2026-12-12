## m1-ts (ts) → m1-engine (engine)

- a: 6327470a94+dirty on rust-experiment, 2026-12-12T03:46:05.919Z, Apple M1, load 5.06 4.09 4.37
- b: 6327470a94+dirty on rust-experiment, 2026-12-12T03:52:10.020Z, Apple M1, load 3.05 3.56 3.98
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                a |                   b |          Δ |
| ------------------------ | ------------------- | ---------------: | ------------------: | ---------: |
| pages/home               | p50 ms              | 1.41 (1.39–1.42) |    1.53 (1.52–1.54) |   +8.5% ❌ |
| pages/home               | p90 ms              | 1.66 (1.64–1.67) |    1.79 (1.77–1.80) |   +7.8% ❌ |
| pages/home               | p99 ms              | 3.16 (3.13–3.17) |    3.14 (3.12–3.18) |    -0.6% ~ |
| pages/home               | req/s               |    663 (654–666) |       613 (607–620) |   -7.5% ❌ |
| pages/home               | RSS peak MiB        |    407 (377–408) |       352 (347–352) |  -13.5% ✅ |
| pages/home               | CPU ms/req          | 1.52 (1.42–1.54) |    1.64 (1.55–1.70) |   +7.9% ❌ |
| pages/watch              | p50 ms              | 2.00 (1.99–2.00) |    2.13 (2.13–2.15) |   +6.5% ❌ |
| pages/watch              | p90 ms              | 2.38 (2.27–2.52) |    2.38 (2.36–2.70) |     0.0% ~ |
| pages/watch              | p99 ms              | 7.96 (6.71–8.65) |    7.64 (6.50–9.08) |    -4.0% ~ |
| pages/watch              | req/s               |    453 (450–463) |       431 (425–439) |   -4.8% ❌ |
| pages/watch              | RSS peak MiB        |    485 (442–543) |       427 (386–488) |   -12.0% ~ |
| pages/watch              | CPU ms/req          | 2.26 (2.25–2.30) |    2.40 (2.29–2.46) |    +6.2% ~ |
| pages/history            | p50 ms              | 4.68 (4.53–4.77) |    4.77 (4.72–4.93) |    +1.9% ~ |
| pages/history            | p90 ms              | 6.07 (5.57–6.28) |    7.04 (6.64–7.32) |  +16.0% ❌ |
| pages/history            | p99 ms              | 9.10 (7.79–9.59) |    8.90 (8.18–10.0) |    -2.2% ~ |
| pages/history            | req/s               |    193 (185–197) |       183 (178–195) |    -4.9% ~ |
| pages/history            | RSS peak MiB        |    577 (573–588) |       537 (534–549) |   -7.0% ✅ |
| pages/history            | CPU ms/req          | 5.70 (5.65–5.97) |    5.99 (5.65–6.30) |    +5.1% ~ |
| pages/latest             | p50 ms              | 14.2 (14.1–14.4) |    14.2 (14.2–14.4) |    +0.1% ~ |
| pages/latest             | p90 ms              | 16.0 (15.5–16.1) |    16.0 (15.9–16.3) |    -0.1% ~ |
| pages/latest             | p99 ms              | 17.7 (17.5–18.6) |    17.3 (17.1–19.7) |    -1.9% ~ |
| pages/latest             | req/s               | 68.9 (67.9–69.1) |    68.2 (67.7–68.4) |    -1.0% ~ |
| pages/latest             | RSS peak MiB        |    619 (618–626) |       582 (577–582) |   -6.0% ✅ |
| pages/latest             | CPU ms/req          | 15.0 (14.9–15.5) |    15.3 (15.1–15.5) |    +2.0% ~ |
| api-json/playlists       | p50 ms              | 1.02 (1.02–1.03) |    1.04 (1.04–1.11) |   +2.0% ❌ |
| api-json/playlists       | p90 ms              | 1.97 (1.96–1.99) |    1.91 (1.91–2.05) |    -3.0% ~ |
| api-json/playlists       | p99 ms              | 2.93 (2.90–3.00) |    3.53 (3.44–3.89) |  +20.5% ❌ |
| api-json/playlists       | req/s               | 6609 (6527–6643) |    6152 (5729–6158) |   -6.9% ❌ |
| api-json/playlists       | RSS peak MiB        |    626 (626–627) |       583 (583–583) |   -7.0% ✅ |
| api-json/playlists       | CPU ms/req          | 0.17 (0.17–0.18) |    0.24 (0.23–0.26) |  +41.2% ❌ |
| api-json/history         | p50 ms              | 17.9 (17.8–18.2) |    18.3 (18.3–18.5) |   +2.2% ❌ |
| api-json/history         | p90 ms              | 35.0 (34.9–35.5) |    35.5 (35.5–35.8) |   +1.7% ❌ |
| api-json/history         | p99 ms              | 38.8 (37.9–39.0) |    39.4 (38.8–40.3) |    +1.6% ~ |
| api-json/history         | req/s               |    385 (381–387) |       377 (376–379) |   -2.0% ❌ |
| api-json/history         | RSS peak MiB        |    627 (627–627) |       584 (583–584) |   -7.0% ✅ |
| api-json/history         | CPU ms/req          | 2.67 (2.64–2.69) |    2.80 (2.80–2.81) |   +4.9% ❌ |
| api-json/subscriptions   | p50 ms              | 6.09 (6.06–6.11) |    6.32 (6.30–6.35) |   +3.8% ❌ |
| api-json/subscriptions   | p90 ms              | 12.0 (11.9–12.0) |    12.3 (12.3–12.4) |   +2.0% ❌ |
| api-json/subscriptions   | p99 ms              | 13.9 (13.9–13.9) |    14.4 (14.3–14.5) |   +3.4% ❌ |
| api-json/subscriptions   | req/s               | 1107 (1104–1113) |    1075 (1073–1079) |   -2.9% ❌ |
| api-json/subscriptions   | RSS peak MiB        |    629 (629–630) |       584 (584–585) |   -7.1% ✅ |
| api-json/subscriptions   | CPU ms/req          | 0.94 (0.93–0.95) |    1.03 (1.03–1.04) |   +9.6% ❌ |
| api-json/auth-feed       | p50 ms              | 47.4 (47.2–47.8) |    47.8 (47.7–48.9) |    +0.9% ~ |
| api-json/auth-feed       | p90 ms              | 91.4 (91.3–91.4) |    91.7 (91.6–92.9) |   +0.3% ❌ |
| api-json/auth-feed       | p99 ms              |    103 (100–106) |       102 (100–103) |    -0.3% ~ |
| api-json/auth-feed       | req/s               |    148 (146–149) |       148 (146–148) |    -0.1% ~ |
| api-json/auth-feed       | RSS peak MiB        |              630 |       585 (585–585) |   -7.2% ✅ |
| api-json/auth-feed       | CPU ms/req          | 6.80 (6.76–6.90) |    6.97 (6.92–7.10) |   +2.5% ❌ |
| api-json/feed            | p50 ms              |   105 (89.5–107) |    92.9 (81.0–99.3) |   -11.5% ~ |
| api-json/feed            | p90 ms              |    169 (144–183) |       141 (139–163) |   -17.0% ~ |
| api-json/feed            | p99 ms              |    226 (196–234) |       199 (176–205) |   -12.1% ~ |
| api-json/feed            | req/s               | 69.3 (68.2–83.0) |    78.8 (74.7–90.8) |   +13.7% ~ |
| api-json/feed            | RSS peak MiB        |              631 |       586 (586–586) |   -7.1% ✅ |
| api-json/feed            | CPU ms/req          | 9.55 (8.58–9.93) |    8.00 (7.38–8.49) |  -16.2% ✅ |
| media/ceiling-8mib       | p50 ms              | 17.8 (17.0–17.8) |    13.9 (13.9–14.1) |  -21.8% ✅ |
| media/ceiling-8mib       | p90 ms              | 34.1 (32.6–34.2) |    26.0 (25.6–27.4) |  -23.7% ✅ |
| media/ceiling-8mib       | p99 ms              | 55.0 (44.3–57.2) |    29.1 (28.9–29.1) |  -47.2% ✅ |
| media/ceiling-8mib       | req/s               |    373 (371–402) |       511 (502–511) |  +37.0% ✅ |
| media/ceiling-8mib       | MiB/s               | 2982 (2971–3213) |    4084 (4018–4084) |  +37.0% ✅ |
| media/ceiling-8mib       | TTFB p50 ms         | 14.5 (13.8–14.7) |    11.5 (11.5–11.7) |  -20.4% ✅ |
| media/ceiling-8mib       | TTFB p99 ms         | 40.7 (37.6–46.0) |    26.5 (26.4–26.6) |  -34.9% ✅ |
| media/ceiling-8mib       | RSS peak MiB        |    631 (631–631) |       586 (586–586) |   -7.1% ✅ |
| media/ceiling-8mib       | CPU ms/req          | 0.05 (0.01–0.07) |    0.01 (0.01–0.05) |   -80.0% ~ |
| media/proxy-8mib         | p50 ms              | 42.0 (41.9–42.3) |    16.8 (16.5–17.2) |  -60.0% ✅ |
| media/proxy-8mib         | p90 ms              | 53.8 (53.3–78.5) |    30.2 (29.8–30.7) |  -44.0% ✅ |
| media/proxy-8mib         | p99 ms              |  81.1 (77.5–158) |    34.3 (33.4–36.9) |  -57.7% ✅ |
| media/proxy-8mib         | req/s               |    181 (155–182) |       408 (401–412) | +125.5% ✅ |
| media/proxy-8mib         | MiB/s               | 1447 (1240–1455) |    3264 (3206–3299) | +125.5% ✅ |
| media/proxy-8mib         | TTFB p50 ms         | 32.6 (32.6–32.7) |    12.2 (11.9–12.5) |  -62.5% ✅ |
| media/proxy-8mib         | TTFB p99 ms         |  61.7 (52.5–133) |    29.7 (29.1–32.2) |  -51.9% ✅ |
| media/proxy-8mib         | RSS peak MiB        |    786 (786–798) |       601 (601–601) |  -23.5% ✅ |
| media/proxy-8mib         | CPU ms/req          | 6.00 (5.85–6.09) |    4.19 (4.17–4.29) |  -30.2% ✅ |
| media/videoplayback-8mib | p50 ms              | 36.0 (35.9–36.0) |    16.7 (16.4–16.8) |  -53.5% ✅ |
| media/videoplayback-8mib | p90 ms              | 42.2 (41.1–43.2) |    30.0 (29.6–30.2) |  -28.8% ✅ |
| media/videoplayback-8mib | p99 ms              | 50.3 (47.9–55.4) |    34.8 (33.3–36.2) |  -30.9% ✅ |
| media/videoplayback-8mib | req/s               |    219 (218–221) |       410 (406–414) |  +87.1% ✅ |
| media/videoplayback-8mib | MiB/s               | 1751 (1740–1767) |    3276 (3249–3311) |  +87.1% ✅ |
| media/videoplayback-8mib | TTFB p50 ms         | 28.0 (28.0–28.1) |    12.2 (12.0–12.3) |  -56.5% ✅ |
| media/videoplayback-8mib | TTFB p99 ms         | 37.6 (37.6–39.6) |    29.5 (28.9–31.1) |  -21.6% ✅ |
| media/videoplayback-8mib | RSS peak MiB        |    810 (810–814) |       602 (602–602) |  -25.7% ✅ |
| media/videoplayback-8mib | CPU ms/req          | 5.07 (5.03–5.10) |    4.16 (4.13–4.17) |  -17.9% ✅ |
| media/proxy-ttfb         | p50 ms              | 0.30 (0.29–0.30) |                0.13 |  -56.7% ✅ |
| media/proxy-ttfb         | p90 ms              | 0.35 (0.34–0.38) |    0.16 (0.15–0.16) |  -54.3% ✅ |
| media/proxy-ttfb         | p99 ms              | 0.69 (0.69–0.95) |                0.34 |  -50.7% ✅ |
| media/proxy-ttfb         | req/s               | 3075 (2974–3092) |    7111 (7061–7113) | +131.2% ✅ |
| media/proxy-ttfb         | MiB/s               |    192 (186–193) |       444 (441–445) | +131.2% ✅ |
| media/proxy-ttfb         | TTFB p50 ms         | 0.29 (0.29–0.30) |                0.13 |  -55.2% ✅ |
| media/proxy-ttfb         | TTFB p99 ms         | 0.68 (0.68–0.94) |                0.33 |  -51.5% ✅ |
| media/proxy-ttfb         | RSS peak MiB        |    816 (815–816) |       604 (604–604) |  -26.0% ✅ |
| media/proxy-ttfb         | CPU ms/req          | 0.24 (0.24–0.25) |                0.05 |  -79.2% ✅ |
| images/vi                | p50 ms              | 0.90 (0.90–0.91) |    0.25 (0.25–0.26) |  -72.2% ✅ |
| images/vi                | p90 ms              | 1.12 (1.11–1.15) |    0.38 (0.37–0.39) |  -66.1% ✅ |
| images/vi                | p99 ms              | 3.06 (3.06–3.13) |    0.64 (0.64–0.68) |  -79.1% ✅ |
| images/vi                | req/s               | 8203 (7978–8223) | 29563 (28626–29772) | +260.4% ✅ |
| images/vi                | MiB/s               |    355 (345–357) |    1251 (1208–1260) | +251.9% ✅ |
| images/vi                | RSS peak MiB        |    817 (817–817) |       606 (606–606) |  -25.9% ✅ |
| images/vi                | CPU ms/req          |             0.17 |                0.07 |  -58.8% ✅ |
| images/transform-cold    | p50 ms              | 15.3 (15.2–15.6) |    12.8 (12.7–13.3) |  -16.2% ✅ |
| images/transform-cold    | p90 ms              | 16.8 (16.7–17.6) |    13.6 (13.5–13.6) |  -19.0% ✅ |
| images/transform-cold    | p99 ms              | 18.9 (18.4–23.6) |    16.3 (15.1–17.6) |  -13.9% ✅ |
| images/transform-cold    | req/s               |    259 (249–259) |       308 (303–311) |  +18.8% ✅ |
| images/transform-cold    | RSS peak MiB        |    900 (900–900) |       628 (628–629) |  -30.2% ✅ |
| images/transform-cold    | CPU ms/req          | 16.6 (16.6–17.0) |    16.2 (15.6–16.4) |   -2.1% ✅ |
| images/transform-warm    | p50 ms              | 0.76 (0.75–0.77) |                0.19 |  -75.0% ✅ |
| images/transform-warm    | p90 ms              | 1.08 (1.08–1.10) |    0.27 (0.26–0.27) |  -75.0% ✅ |
| images/transform-warm    | p99 ms              | 2.70 (2.63–2.75) |    0.38 (0.37–0.38) |  -85.9% ✅ |
| images/transform-warm    | req/s               | 9945 (9890–9982) | 39832 (39624–39855) | +300.5% ✅ |
| images/transform-warm    | RSS peak MiB        |              918 |       644 (644–644) |  -29.9% ✅ |
| images/transform-warm    | CPU ms/req          |             0.15 |                0.09 |  -40.0% ✅ |
| maintenance/history-page | p50 ms              | 8.47 (8.45–8.60) |    8.63 (8.58–8.72) |    +1.9% ~ |
| maintenance/history-page | p90 ms              | 11.1 (11.1–11.2) |    11.2 (11.1–11.2) |    +0.1% ~ |
| maintenance/history-page | p99 ms              | 13.1 (12.6–13.2) |    14.5 (13.6–14.7) |  +10.9% ❌ |
| maintenance/history-page | req/s               |    188 (130–190) |       185 (126–185) |    -1.5% ~ |
| maintenance/history-page | RSS peak MiB        |  1002 (954–1002) |       730 (730–733) |  -27.1% ✅ |
| maintenance/history-page | CPU ms/req          | 5.69 (5.64–8.11) |    6.01 (6.01–8.53) |    +5.6% ~ |
| maintenance/history-page | p99 during jobs ms  |   978 (973–3850) |    1016 (1012–2689) |    +3.8% ~ |
| maintenance/history-page | max during jobs ms  |   978 (973–3850) |    1016 (1012–2689) |    +3.8% ~ |
| maintenance/history-page | p99 outside jobs ms | 12.4 (12.4–13.0) |    13.1 (12.5–13.5) |    +6.1% ~ |
| maintenance/history-page | cache-prune ms      |   726 (726–3843) |      730 (728–3997) |    +0.5% ~ |
| maintenance/history-page | db-maintenance ms   |    968 (961–985) |    1004 (1001–1020) |   +3.7% ❌ |
