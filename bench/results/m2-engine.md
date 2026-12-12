## m2-ts (ts) → m2-engine (engine)

- a: 276bc20330+dirty on rust-experiment, 2026-12-12T05:24:24.549Z, Apple M1, load 5.23 3.11 2.82
- b: 276bc20330+dirty on rust-experiment, 2026-12-12T05:30:27.704Z, Apple M1, load 2.94 2.9 2.79
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                a |                   b |          Δ |
| ------------------------ | ------------------- | ---------------: | ------------------: | ---------: |
| pages/home               | p50 ms              | 1.41 (1.38–1.43) |    1.54 (1.51–1.55) |   +9.2% ❌ |
| pages/home               | p90 ms              | 1.59 (1.53–1.78) |    1.81 (1.70–1.87) |   +13.8% ~ |
| pages/home               | p99 ms              | 3.10 (3.01–3.20) |    3.11 (3.04–3.13) |    +0.3% ~ |
| pages/home               | req/s               |    670 (643–688) |       606 (604–631) |   -9.6% ❌ |
| pages/home               | RSS peak MiB        |    385 (353–386) |       357 (347–359) |    -7.3% ~ |
| pages/home               | CPU ms/req          | 1.52 (1.38–1.56) |    1.67 (1.53–1.71) |    +9.9% ~ |
| pages/watch              | p50 ms              | 1.97 (1.97–1.98) |    2.12 (2.11–2.12) |   +7.6% ❌ |
| pages/watch              | p90 ms              | 2.24 (2.20–2.28) |    2.38 (2.31–2.43) |   +6.2% ❌ |
| pages/watch              | p99 ms              | 7.56 (6.17–8.32) |    7.56 (6.11–8.62) |     0.0% ~ |
| pages/watch              | req/s               |    473 (465–475) |       443 (443–444) |   -6.2% ❌ |
| pages/watch              | RSS peak MiB        |    457 (425–506) |       410 (379–518) |   -10.4% ~ |
| pages/watch              | CPU ms/req          | 2.19 (2.16–2.30) |    2.33 (2.32–2.36) |   +6.4% ❌ |
| pages/history            | p50 ms              | 4.63 (4.50–4.76) |    4.70 (4.60–4.86) |    +1.5% ~ |
| pages/history            | p90 ms              | 6.63 (5.31–7.10) |    5.60 (5.52–6.42) |   -15.5% ~ |
| pages/history            | p99 ms              | 8.06 (7.76–10.2) |    8.86 (7.66–9.67) |    +9.9% ~ |
| pages/history            | req/s               |    193 (187–201) |       199 (189–203) |    +3.0% ~ |
| pages/history            | RSS peak MiB        |    525 (522–593) |       546 (545–553) |    +4.1% ~ |
| pages/history            | CPU ms/req          | 5.58 (5.30–6.08) |    5.75 (5.59–6.16) |    +3.0% ~ |
| pages/latest             | p50 ms              | 14.1 (14.0–14.2) |    14.6 (14.3–14.6) |   +3.0% ❌ |
| pages/latest             | p90 ms              | 15.8 (15.7–16.3) |    16.4 (16.1–16.5) |    +3.9% ~ |
| pages/latest             | p99 ms              | 17.4 (16.9–18.3) |    17.7 (17.4–18.4) |    +1.9% ~ |
| pages/latest             | req/s               | 69.5 (68.3–69.8) |    66.9 (66.8–68.0) |   -3.7% ❌ |
| pages/latest             | RSS peak MiB        |    559 (554–563) |       592 (592–596) |   +6.0% ❌ |
| pages/latest             | CPU ms/req          | 15.0 (14.9–15.4) |    15.6 (15.3–15.9) |    +3.9% ~ |
| api-json/playlists       | p50 ms              | 1.03 (1.03–1.04) |    1.04 (1.03–1.05) |    +1.0% ~ |
| api-json/playlists       | p90 ms              | 1.99 (1.99–2.02) |    1.91 (1.88–1.93) |   -4.0% ✅ |
| api-json/playlists       | p99 ms              | 2.96 (2.94–2.97) |    3.46 (3.45–3.59) |  +16.9% ❌ |
| api-json/playlists       | req/s               | 6540 (6456–6552) |    6162 (6083–6229) |   -5.8% ❌ |
| api-json/playlists       | RSS peak MiB        |              564 |       597 (597–597) |   +5.9% ❌ |
| api-json/playlists       | CPU ms/req          | 0.17 (0.17–0.18) |    0.23 (0.23–0.25) |  +35.3% ❌ |
| api-json/history         | p50 ms              | 18.0 (17.9–18.1) |    18.4 (18.3–18.5) |   +1.9% ❌ |
| api-json/history         | p90 ms              | 35.6 (35.5–35.7) |    35.8 (35.7–36.0) |    +0.4% ~ |
| api-json/history         | p99 ms              | 38.2 (38.0–38.3) |    38.8 (38.6–39.5) |   +1.6% ❌ |
| api-json/history         | req/s               |    382 (382–384) |       377 (375–377) |   -1.2% ❌ |
| api-json/history         | RSS peak MiB        |              564 |                 598 |   +5.9% ❌ |
| api-json/history         | CPU ms/req          | 2.69 (2.66–2.70) |    2.80 (2.80–2.84) |   +4.1% ❌ |
| api-json/subscriptions   | p50 ms              | 6.07 (6.05–6.14) |    6.26 (6.22–6.30) |   +3.1% ❌ |
| api-json/subscriptions   | p90 ms              | 12.0 (12.0–12.0) |    12.2 (12.1–12.3) |   +2.2% ❌ |
| api-json/subscriptions   | p99 ms              | 13.9 (13.9–14.3) |    14.2 (14.1–14.3) |    +1.8% ~ |
| api-json/subscriptions   | req/s               | 1109 (1096–1117) |    1087 (1081–1099) |    -1.9% ~ |
| api-json/subscriptions   | RSS peak MiB        |    567 (567–567) |                 598 |   +5.3% ❌ |
| api-json/subscriptions   | CPU ms/req          | 0.94 (0.94–0.95) |    1.02 (1.01–1.03) |   +8.5% ❌ |
| api-json/auth-feed       | p50 ms              | 47.2 (47.1–47.3) |    48.8 (48.8–49.1) |   +3.3% ❌ |
| api-json/auth-feed       | p90 ms              | 91.5 (90.8–91.6) |    93.5 (91.3–93.5) |    +2.2% ~ |
| api-json/auth-feed       | p99 ms              |   100 (99.5–101) |       104 (103–105) |   +3.9% ❌ |
| api-json/auth-feed       | req/s               |    149 (149–150) |       145 (145–145) |   -2.7% ❌ |
| api-json/auth-feed       | RSS peak MiB        |    568 (568–568) |       598 (598–598) |   +5.4% ❌ |
| api-json/auth-feed       | CPU ms/req          | 6.76 (6.74–6.81) |    7.10 (7.06–7.11) |   +5.0% ❌ |
| api-json/feed            | p50 ms              | 93.3 (82.1–96.0) |    93.3 (81.7–95.8) |    -0.0% ~ |
| api-json/feed            | p90 ms              |    162 (135–171) |       154 (139–170) |    -5.1% ~ |
| api-json/feed            | p99 ms              |    197 (177–201) |       194 (176–199) |    -1.6% ~ |
| api-json/feed            | req/s               | 78.9 (76.6–91.7) |    79.5 (76.7–91.2) |    +0.8% ~ |
| api-json/feed            | RSS peak MiB        |              568 |                 599 |   +5.4% ❌ |
| api-json/feed            | CPU ms/req          | 7.86 (7.24–8.12) |    7.93 (7.37–8.36) |    +0.9% ~ |
| media/ceiling-8mib       | p50 ms              | 13.5 (13.0–14.1) |    13.8 (13.4–14.2) |    +2.1% ~ |
| media/ceiling-8mib       | p90 ms              | 24.2 (24.0–27.1) |    25.7 (23.7–27.3) |    +6.3% ~ |
| media/ceiling-8mib       | p99 ms              | 29.2 (29.1–32.0) |    30.2 (28.5–32.1) |    +3.6% ~ |
| media/ceiling-8mib       | req/s               |    524 (505–531) |       514 (494–533) |    -1.9% ~ |
| media/ceiling-8mib       | MiB/s               | 4191 (4036–4245) |    4112 (3950–4262) |    -1.9% ~ |
| media/ceiling-8mib       | TTFB p50 ms         | 10.7 (9.88–11.8) |    11.5 (10.7–11.8) |    +7.6% ~ |
| media/ceiling-8mib       | TTFB p99 ms         | 26.5 (25.6–27.2) |    26.2 (25.5–28.6) |    -1.4% ~ |
| media/ceiling-8mib       | RSS peak MiB        |    568 (568–568) |       599 (599–599) |   +5.4% ❌ |
| media/ceiling-8mib       | CPU ms/req          | 0.01 (0.01–0.05) |    0.01 (0.00–0.05) |     0.0% ~ |
| media/proxy-8mib         | p50 ms              | 35.8 (35.6–36.2) |    16.7 (16.5–16.7) |  -53.4% ✅ |
| media/proxy-8mib         | p90 ms              | 41.8 (41.5–42.2) |    30.2 (29.9–30.3) |  -27.7% ✅ |
| media/proxy-8mib         | p99 ms              | 50.6 (47.4–52.2) |    33.9 (33.3–34.1) |  -32.9% ✅ |
| media/proxy-8mib         | req/s               |    220 (218–222) |       410 (409–414) |  +86.5% ✅ |
| media/proxy-8mib         | MiB/s               | 1759 (1743–1776) |    3281 (3272–3308) |  +86.5% ✅ |
| media/proxy-8mib         | TTFB p50 ms         | 27.9 (27.5–28.3) |    12.1 (12.0–12.2) |  -56.7% ✅ |
| media/proxy-8mib         | TTFB p99 ms         | 37.5 (36.4–38.1) |    29.3 (29.0–29.8) |  -21.9% ✅ |
| media/proxy-8mib         | RSS peak MiB        |    744 (744–744) |       612 (612–612) |  -17.8% ✅ |
| media/proxy-8mib         | CPU ms/req          | 5.03 (4.97–5.20) |    4.18 (4.03–4.21) |  -16.9% ✅ |
| media/videoplayback-8mib | p50 ms              | 35.7 (35.6–35.9) |    16.6 (16.6–16.7) |  -53.4% ✅ |
| media/videoplayback-8mib | p90 ms              | 42.0 (41.0–42.4) |    30.0 (29.9–30.0) |  -28.7% ✅ |
| media/videoplayback-8mib | p99 ms              | 51.4 (50.2–52.7) |    34.0 (33.8–34.2) |  -33.8% ✅ |
| media/videoplayback-8mib | req/s               |    221 (220–222) |       410 (408–412) |  +85.6% ✅ |
| media/videoplayback-8mib | MiB/s               | 1767 (1763–1772) |    3281 (3264–3294) |  +85.6% ✅ |
| media/videoplayback-8mib | TTFB p50 ms         | 27.7 (27.6–28.3) |    12.2 (12.1–12.2) |  -56.2% ✅ |
| media/videoplayback-8mib | TTFB p99 ms         | 37.5 (37.2–38.0) |    29.4 (29.2–29.6) |  -21.6% ✅ |
| media/videoplayback-8mib | RSS peak MiB        |    747 (747–747) |       613 (613–613) |  -18.0% ✅ |
| media/videoplayback-8mib | CPU ms/req          | 5.04 (5.03–5.06) |    4.17 (4.10–4.25) |  -17.3% ✅ |
| media/proxy-ttfb         | p50 ms              | 0.29 (0.29–0.30) |    0.13 (0.13–0.14) |  -55.2% ✅ |
| media/proxy-ttfb         | p90 ms              |             0.34 |    0.16 (0.15–0.16) |  -52.9% ✅ |
| media/proxy-ttfb         | p99 ms              | 0.68 (0.68–0.70) |    0.34 (0.33–0.35) |  -50.0% ✅ |
| media/proxy-ttfb         | req/s               | 3115 (3077–3118) |    7053 (6972–7093) | +126.4% ✅ |
| media/proxy-ttfb         | MiB/s               |    195 (192–195) |       441 (436–443) | +126.4% ✅ |
| media/proxy-ttfb         | TTFB p50 ms         |             0.29 |                0.13 |  -55.2% ✅ |
| media/proxy-ttfb         | TTFB p99 ms         | 0.67 (0.67–0.69) |    0.33 (0.32–0.34) |  -50.7% ✅ |
| media/proxy-ttfb         | RSS peak MiB        |    750 (750–751) |                 614 |  -18.1% ✅ |
| media/proxy-ttfb         | CPU ms/req          |             0.24 |                0.05 |  -79.2% ✅ |
| images/vi                | p50 ms              | 0.91 (0.90–0.92) |                0.25 |  -72.5% ✅ |
| images/vi                | p90 ms              | 1.13 (1.09–1.14) |    0.38 (0.37–0.38) |  -66.4% ✅ |
| images/vi                | p99 ms              | 3.03 (3.00–3.09) |    0.65 (0.65–0.66) |  -78.5% ✅ |
| images/vi                | req/s               | 8150 (8035–8321) | 29523 (29276–29607) | +262.2% ✅ |
| images/vi                | MiB/s               |    353 (348–361) |    1246 (1240–1252) | +252.7% ✅ |
| images/vi                | RSS peak MiB        |    752 (752–752) |                 616 |  -18.1% ✅ |
| images/vi                | CPU ms/req          | 0.17 (0.16–0.17) |                0.07 |  -58.8% ✅ |
| images/transform-cold    | p50 ms              | 15.4 (15.3–15.4) |    12.3 (12.3–12.3) |  -20.2% ✅ |
| images/transform-cold    | p90 ms              | 16.9 (16.8–17.0) |    13.0 (13.0–13.2) |  -23.4% ✅ |
| images/transform-cold    | p99 ms              | 18.8 (18.1–20.7) |    14.7 (14.5–16.5) |  -21.9% ✅ |
| images/transform-cold    | req/s               |    257 (255–258) |       323 (319–323) |  +25.7% ✅ |
| images/transform-cold    | RSS peak MiB        |    836 (832–837) |       637 (637–638) |  -23.8% ✅ |
| images/transform-cold    | CPU ms/req          | 16.7 (16.7–16.7) |    15.9 (15.8–15.9) |   -4.9% ✅ |
| images/transform-warm    | p50 ms              | 0.76 (0.75–0.76) |                0.19 |  -75.0% ✅ |
| images/transform-warm    | p90 ms              | 1.10 (1.08–1.10) |    0.27 (0.26–0.27) |  -75.5% ✅ |
| images/transform-warm    | p99 ms              | 2.80 (2.70–2.87) |                0.38 |  -86.4% ✅ |
| images/transform-warm    | req/s               | 9876 (9854–9997) | 39789 (39283–39945) | +302.9% ✅ |
| images/transform-warm    | RSS peak MiB        |              850 |                 655 |  -23.0% ✅ |
| images/transform-warm    | CPU ms/req          | 0.15 (0.14–0.15) |                0.09 |  -40.0% ✅ |
| maintenance/history-page | p50 ms              | 8.52 (8.48–8.58) |    8.73 (8.71–8.89) |   +2.5% ❌ |
| maintenance/history-page | p90 ms              | 11.1 (11.0–11.4) |    11.4 (11.3–11.5) |    +2.6% ~ |
| maintenance/history-page | p99 ms              | 13.5 (13.1–14.2) |    13.7 (13.1–14.0) |    +1.4% ~ |
| maintenance/history-page | req/s               |    187 (125–188) |       212 (211–213) |  +13.5% ✅ |
| maintenance/history-page | RSS peak MiB        |    934 (930–934) |       650 (639–658) |  -30.4% ✅ |
| maintenance/history-page | CPU ms/req          | 5.75 (5.68–8.39) |    6.14 (6.12–6.16) |    +6.8% ~ |
| maintenance/history-page | p99 during jobs ms  | 1018 (1015–4009) |    15.4 (13.6–16.3) |  -98.5% ✅ |
| maintenance/history-page | max during jobs ms  | 1018 (1015–4009) |    19.9 (18.3–19.9) |  -98.0% ✅ |
| maintenance/history-page | p99 outside jobs ms | 12.9 (12.9–13.3) |    12.4 (12.3–13.0) |    -3.7% ~ |
| maintenance/history-page | cache-prune ms      |   735 (723–4009) |    1865 (1852–1907) |  +153.8% ~ |
| maintenance/history-page | db-maintenance ms   | 1009 (1006–1022) |    1095 (1095–1174) |   +8.5% ❌ |
