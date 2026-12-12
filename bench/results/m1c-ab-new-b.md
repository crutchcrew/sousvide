## m1c-ab-base-b (engine) → m1c-ab-new-b (engine)

- a: 9cbf883bba+dirty on ak/engine-hardening-container, 2026-12-12T03:33:50.009Z, Apple M1, load 3.3 4.75 5.31
- b: 9cbf883bba+dirty on ak/engine-hardening-container, 2026-12-12T03:36:56.729Z, Apple M1, load 2.67 4 4.89
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                   | metric       |                a |                b |        Δ |
| ---------------------- | ------------ | ---------------: | ---------------: | -------: |
| pages/home             | p50 ms       | 1.57 (1.55–1.58) | 1.56 (1.54–1.56) |  -0.6% ~ |
| pages/home             | p90 ms       | 1.91 (1.91–2.25) | 1.83 (1.76–1.91) |  -4.2% ~ |
| pages/home             | p99 ms       | 3.40 (3.31–4.56) | 3.18 (3.16–3.25) | -6.5% ✅ |
| pages/home             | req/s        |    586 (553–592) |    598 (597–612) | +2.1% ✅ |
| pages/home             | RSS peak MiB |    339 (333–343) |    359 (356–361) | +5.8% ❌ |
| pages/home             | CPU ms/req   | 1.71 (1.64–1.84) | 1.70 (1.57–1.71) |  -0.6% ~ |
| pages/watch            | p50 ms       |             2.14 | 2.14 (2.13–2.14) |   0.0% ~ |
| pages/watch            | p90 ms       | 2.52 (2.38–2.54) | 2.44 (2.43–2.46) |  -3.2% ~ |
| pages/watch            | p99 ms       | 7.33 (6.53–9.11) | 7.84 (6.34–8.57) |  +7.0% ~ |
| pages/watch            | req/s        |    431 (418–437) |    433 (428–437) |  +0.6% ~ |
| pages/watch            | RSS peak MiB |    423 (379–513) |    457 (420–511) |  +8.1% ~ |
| pages/watch            | CPU ms/req   | 2.37 (2.35–2.58) | 2.36 (2.35–2.45) |  -0.4% ~ |
| pages/history          | p50 ms       | 5.19 (4.93–5.21) | 5.02 (4.99–5.31) |  -3.3% ~ |
| pages/history          | p90 ms       | 7.37 (7.04–8.18) | 7.42 (6.73–7.71) |  +0.7% ~ |
| pages/history          | p99 ms       | 11.2 (10.5–13.4) | 8.71 (8.25–10.9) | -22.2% ~ |
| pages/history          | req/s        |    174 (160–175) |    172 (169–185) |  -1.2% ~ |
| pages/history          | RSS peak MiB |    535 (530–551) |    533 (532–553) |  -0.2% ~ |
| pages/history          | CPU ms/req   | 6.26 (6.20–6.65) | 6.14 (5.83–6.85) |  -1.9% ~ |
| pages/latest           | p50 ms       | 14.8 (14.6–15.0) | 14.3 (14.3–14.7) |  -3.2% ~ |
| pages/latest           | p90 ms       | 16.7 (16.5–19.8) | 16.3 (16.1–16.6) |  -2.2% ~ |
| pages/latest           | p99 ms       | 24.1 (19.8–33.5) | 21.8 (18.3–22.5) |  -9.6% ~ |
| pages/latest           | req/s        | 65.5 (61.2–67.1) | 67.4 (66.3–68.0) |  +2.9% ~ |
| pages/latest           | RSS peak MiB |    564 (560–567) |    563 (560–564) |  -0.1% ~ |
| pages/latest           | CPU ms/req   | 15.6 (15.4–16.8) | 15.6 (15.4–15.6) |  -0.2% ~ |
| api-json/playlists     | p50 ms       | 1.07 (1.07–1.08) | 1.08 (1.06–1.09) |  +0.9% ~ |
| api-json/playlists     | p90 ms       | 1.97 (1.96–1.99) | 1.98 (1.92–1.99) |  +0.5% ~ |
| api-json/playlists     | p99 ms       | 3.75 (3.70–3.84) | 3.80 (3.66–3.88) |  +1.3% ~ |
| api-json/playlists     | req/s        | 5846 (5791–5929) | 5839 (5771–6014) |  -0.1% ~ |
| api-json/playlists     | RSS peak MiB |    568 (568–568) |    566 (566–566) | -0.4% ✅ |
| api-json/playlists     | CPU ms/req   | 0.25 (0.24–0.25) | 0.24 (0.24–0.25) |  -4.0% ~ |
| api-json/history       | p50 ms       | 18.7 (18.5–18.9) | 18.4 (18.1–18.5) |  -1.7% ~ |
| api-json/history       | p90 ms       | 36.2 (35.9–37.1) | 35.6 (35.4–35.7) | -1.6% ✅ |
| api-json/history       | p99 ms       | 39.7 (39.3–39.8) | 40.2 (40.2–41.9) | +1.3% ❌ |
| api-json/history       | req/s        |    371 (366–375) |    378 (374–379) |  +1.8% ~ |
| api-json/history       | RSS peak MiB |    569 (569–569) |    567 (567–567) | -0.4% ✅ |
| api-json/history       | CPU ms/req   | 2.86 (2.80–2.88) | 2.79 (2.77–2.82) |  -2.4% ~ |
| api-json/subscriptions | p50 ms       | 6.38 (6.31–6.41) | 6.34 (6.32–6.35) |  -0.6% ~ |
| api-json/subscriptions | p90 ms       | 12.4 (12.3–12.4) | 12.3 (12.2–12.3) |  -0.2% ~ |
| api-json/subscriptions | p99 ms       | 14.8 (14.6–15.1) | 14.6 (14.3–15.4) |  -1.5% ~ |
| api-json/subscriptions | req/s        | 1062 (1062–1074) | 1076 (1058–1077) |  +1.3% ~ |
| api-json/subscriptions | RSS peak MiB |    570 (570–570) |    568 (568–568) | -0.4% ✅ |
| api-json/subscriptions | CPU ms/req   | 1.05 (1.03–1.05) | 1.03 (1.03–1.04) |  -1.9% ~ |
| api-json/auth-feed     | p50 ms       | 48.2 (48.0–48.7) | 48.9 (48.7–51.8) |  +1.5% ~ |
| api-json/auth-feed     | p90 ms       | 92.1 (92.1–92.1) | 93.6 (93.5–94.0) | +1.6% ❌ |
| api-json/auth-feed     | p99 ms       |    103 (102–105) |    107 (103–110) |  +3.1% ~ |
| api-json/auth-feed     | req/s        |    147 (146–147) |    144 (140–146) | -2.0% ❌ |
| api-json/auth-feed     | RSS peak MiB |    571 (571–571) |    569 (569–569) | -0.4% ✅ |
| api-json/auth-feed     | CPU ms/req   | 7.01 (6.99–7.08) | 7.15 (7.05–7.29) |  +2.0% ~ |
| api-json/feed          | p50 ms       | 93.0 (81.1–98.6) |  97.8 (83.5–103) |  +5.1% ~ |
| api-json/feed          | p90 ms       |    163 (143–171) |    164 (140–168) |  +0.3% ~ |
| api-json/feed          | p99 ms       |    196 (179–208) |    214 (186–221) |  +9.2% ~ |
| api-json/feed          | req/s        | 79.1 (74.9–89.8) | 75.4 (72.2–88.4) |  -4.7% ~ |
| api-json/feed          | RSS peak MiB |              571 |    569 (569–569) | -0.3% ✅ |
| api-json/feed          | CPU ms/req   | 7.98 (7.50–8.33) | 8.45 (7.53–8.89) |  +5.9% ~ |
