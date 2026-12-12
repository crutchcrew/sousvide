## m1c-ts (ts) → m1c-engine-unix (engine)

- a: d2f5b6a544+dirty on ak/engine-hardening-container, 2026-12-12T02:49:02.119Z, Apple M1, load 2.02 3.63 4.04
- b: d2f5b6a544+dirty on ak/engine-hardening-container, 2026-12-12T02:55:20.149Z, Apple M1, load 2.87 3.05 3.57
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                   | metric       |                a |                b |          Δ |
| ---------------------- | ------------ | ---------------: | ---------------: | ---------: |
| pages/home             | p50 ms       | 1.41 (1.40–1.42) | 4.06 (1.55–5.58) | +187.9% ❌ |
| pages/home             | p90 ms       | 1.66 (1.66–1.73) | 6.71 (1.89–9.04) | +304.2% ❌ |
| pages/home             | p99 ms       | 3.25 (3.24–3.36) | 15.8 (3.36–18.8) |  +385.2% ~ |
| pages/home             | req/s        |    653 (649–657) |    226 (158–599) |  -65.4% ❌ |
| pages/home             | RSS peak MiB |    372 (338–372) |    358 (357–358) |    -3.8% ~ |
| pages/home             | CPU ms/req   | 1.52 (1.45–1.54) | 4.10 (1.75–5.63) | +169.7% ❌ |
| pages/watch            | p50 ms       | 1.99 (1.98–1.99) | 5.78 (5.63–6.18) | +190.5% ❌ |
| pages/watch            | p90 ms       | 2.26 (2.26–2.38) | 9.16 (8.85–9.96) | +305.3% ❌ |
| pages/watch            | p99 ms       | 7.72 (6.56–8.93) | 18.5 (18.0–18.9) | +139.4% ❌ |
| pages/watch            | req/s        |    459 (451–467) |    157 (144–161) |  -65.8% ❌ |
| pages/watch            | RSS peak MiB |    474 (403–532) |    390 (364–403) |   -17.7% ~ |
| pages/watch            | CPU ms/req   | 2.22 (2.19–2.35) | 6.71 (6.62–7.42) | +202.3% ❌ |
| pages/history          | p50 ms       | 4.54 (4.48–4.77) | 13.9 (7.53–22.2) | +206.2% ❌ |
| pages/history          | p90 ms       | 6.34 (6.11–7.01) | 21.7 (13.3–34.2) | +241.8% ❌ |
| pages/history          | p99 ms       | 8.02 (7.59–10.1) | 49.5 (16.9–69.7) | +517.6% ❌ |
| pages/history          | req/s        |    190 (188–202) |  64.6 (43.0–105) |  -66.1% ❌ |
| pages/history          | RSS peak MiB |    553 (552–610) |    439 (435–516) |  -20.7% ✅ |
| pages/history          | CPU ms/req   | 5.38 (5.23–6.10) | 13.8 (10.2–19.9) | +155.8% ❌ |
| pages/latest           | p50 ms       | 14.3 (14.3–14.4) | 15.5 (15.3–17.3) |   +8.1% ❌ |
| pages/latest           | p90 ms       | 16.2 (16.0–16.3) | 17.5 (17.2–21.0) |   +8.3% ❌ |
| pages/latest           | p99 ms       | 18.8 (18.7–19.8) | 22.1 (18.6–28.9) |   +17.4% ~ |
| pages/latest           | req/s        | 68.0 (68.0–68.2) | 63.0 (55.4–63.8) |   -7.4% ❌ |
| pages/latest           | RSS peak MiB |    590 (576–591) |    478 (475–478) |  -19.0% ✅ |
| pages/latest           | CPU ms/req   | 15.2 (15.1–15.4) | 16.8 (16.4–19.6) |  +10.1% ❌ |
| api-json/playlists     | p50 ms       | 1.03 (1.03–1.04) | 1.51 (1.26–1.98) |  +46.6% ❌ |
| api-json/playlists     | p90 ms       | 2.00 (1.99–2.00) | 4.73 (2.44–5.90) | +136.5% ❌ |
| api-json/playlists     | p99 ms       | 3.23 (3.09–3.29) | 12.3 (6.94–13.2) | +279.9% ❌ |
| api-json/playlists     | req/s        | 6444 (6365–6473) | 3519 (2704–4811) |  -45.4% ❌ |
| api-json/playlists     | RSS peak MiB |    591 (591–591) |    480 (479–480) |  -18.8% ✅ |
| api-json/playlists     | CPU ms/req   | 0.17 (0.17–0.18) | 0.40 (0.33–0.50) | +135.3% ❌ |
| api-json/history       | p50 ms       | 18.4 (18.2–18.5) | 20.3 (19.4–21.6) |  +10.3% ❌ |
| api-json/history       | p90 ms       | 35.7 (35.7–35.9) | 37.4 (36.2–38.6) |   +4.9% ❌ |
| api-json/history       | p99 ms       | 44.4 (38.6–45.2) | 50.4 (44.9–58.5) |   +13.6% ~ |
| api-json/history       | req/s        |    371 (366–380) |    344 (314–364) |   -7.4% ❌ |
| api-json/history       | RSS peak MiB |    591 (591–591) |    547 (543–548) |   -7.5% ✅ |
| api-json/history       | CPU ms/req   | 2.75 (2.68–2.76) | 3.06 (2.91–3.39) |  +11.3% ❌ |
| api-json/subscriptions | p50 ms       | 6.23 (6.17–6.26) | 6.42 (6.31–6.56) |   +3.0% ❌ |
| api-json/subscriptions | p90 ms       | 12.2 (12.2–12.3) | 12.3 (12.2–12.4) |    +1.2% ~ |
| api-json/subscriptions | p99 ms       | 15.2 (15.0–15.7) | 14.5 (14.4–16.6) |    -4.3% ~ |
| api-json/subscriptions | req/s        | 1071 (1068–1074) | 1066 (1043–1078) |    -0.4% ~ |
| api-json/subscriptions | RSS peak MiB |    592 (592–592) |    571 (571–572) |   -3.4% ✅ |
| api-json/subscriptions | CPU ms/req   | 0.97 (0.96–0.97) | 1.04 (1.03–1.07) |   +7.2% ❌ |
| api-json/auth-feed     | p50 ms       | 47.6 (47.2–47.8) | 53.6 (53.5–53.8) |  +12.6% ❌ |
| api-json/auth-feed     | p90 ms       | 92.5 (91.9–92.7) | 62.5 (60.3–67.4) |  -32.4% ✅ |
| api-json/auth-feed     | p99 ms       |   101 (99.8–102) |  98.8 (97.9–101) |    -2.1% ~ |
| api-json/auth-feed     | req/s        |    149 (147–149) |    146 (145–147) |   -2.0% ❌ |
| api-json/auth-feed     | RSS peak MiB |              592 |    572 (572–572) |   -3.4% ✅ |
| api-json/auth-feed     | CPU ms/req   | 6.81 (6.79–6.87) | 7.08 (7.05–7.12) |   +4.0% ❌ |
| api-json/feed          | p50 ms       |  96.5 (84.4–100) |  97.4 (82.9–101) |    +0.9% ~ |
| api-json/feed          | p90 ms       |    131 (120–175) |    165 (133–177) |   +26.1% ~ |
| api-json/feed          | p99 ms       |    204 (181–213) |    204 (176–210) |    +0.1% ~ |
| api-json/feed          | req/s        | 76.6 (73.1–89.1) | 75.0 (72.9–90.6) |    -2.1% ~ |
| api-json/feed          | RSS peak MiB |    593 (593–593) |              573 |   -3.4% ✅ |
| api-json/feed          | CPU ms/req   | 7.99 (7.44–8.43) | 8.69 (7.54–8.88) |    +8.8% ~ |
