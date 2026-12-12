## m1c-ts (ts) → m1c-engine-tcp (engine)

- a: d2f5b6a544+dirty on ak/engine-hardening-container, 2026-12-12T02:49:02.119Z, Apple M1, load 2.02 3.63 4.04
- b: d2f5b6a544+dirty on ak/engine-hardening-container, 2026-12-12T02:52:11.909Z, Apple M1, load 1.83 2.96 3.68
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                   | metric       |                a |                b |          Δ |
| ---------------------- | ------------ | ---------------: | ---------------: | ---------: |
| pages/home             | p50 ms       | 1.41 (1.40–1.42) | 1.60 (1.59–1.61) |  +13.5% ❌ |
| pages/home             | p90 ms       | 1.66 (1.66–1.73) | 2.06 (1.97–2.20) |  +24.1% ❌ |
| pages/home             | p99 ms       | 3.25 (3.24–3.36) | 4.75 (4.11–5.09) |  +46.2% ❌ |
| pages/home             | req/s        |    653 (649–657) |    563 (559–571) |  -13.8% ❌ |
| pages/home             | RSS peak MiB |    372 (338–372) |    349 (344–353) |    -6.2% ~ |
| pages/home             | CPU ms/req   | 1.52 (1.45–1.54) | 1.76 (1.70–1.79) |  +15.8% ❌ |
| pages/watch            | p50 ms       | 1.99 (1.98–1.99) | 2.17 (2.17–2.18) |   +9.0% ❌ |
| pages/watch            | p90 ms       | 2.26 (2.26–2.38) | 2.50 (2.49–2.61) |  +10.6% ❌ |
| pages/watch            | p99 ms       | 7.72 (6.56–8.93) | 8.00 (6.53–8.16) |    +3.6% ~ |
| pages/watch            | req/s        |    459 (451–467) |    422 (421–423) |   -8.1% ❌ |
| pages/watch            | RSS peak MiB |    474 (403–532) |    457 (393–480) |    -3.6% ~ |
| pages/watch            | CPU ms/req   | 2.22 (2.19–2.35) | 2.43 (2.43–2.44) |   +9.5% ❌ |
| pages/history          | p50 ms       | 4.54 (4.48–4.77) | 4.85 (4.76–5.03) |    +6.8% ~ |
| pages/history          | p90 ms       | 6.34 (6.11–7.01) | 7.28 (7.13–8.30) |  +14.8% ❌ |
| pages/history          | p99 ms       | 8.02 (7.59–10.1) | 8.84 (8.29–9.55) |   +10.2% ~ |
| pages/history          | req/s        |    190 (188–202) |    181 (176–192) |    -5.1% ~ |
| pages/history          | RSS peak MiB |    553 (552–610) |    527 (522–539) |   -4.7% ✅ |
| pages/history          | CPU ms/req   | 5.38 (5.23–6.10) | 5.99 (5.71–6.29) |   +11.3% ~ |
| pages/latest           | p50 ms       | 14.3 (14.3–14.4) | 14.9 (14.6–16.1) |   +4.1% ❌ |
| pages/latest           | p90 ms       | 16.2 (16.0–16.3) | 17.1 (16.4–22.4) |   +5.7% ❌ |
| pages/latest           | p99 ms       | 18.8 (18.7–19.8) | 25.5 (18.6–32.8) |   +35.5% ~ |
| pages/latest           | req/s        | 68.0 (68.0–68.2) | 65.1 (57.6–66.9) |   -4.3% ❌ |
| pages/latest           | RSS peak MiB |    590 (576–591) |    568 (563–569) |   -3.8% ✅ |
| pages/latest           | CPU ms/req   | 15.2 (15.1–15.4) | 16.0 (15.8–18.1) |   +5.2% ❌ |
| api-json/playlists     | p50 ms       | 1.03 (1.03–1.04) | 1.21 (1.07–2.12) |  +17.5% ❌ |
| api-json/playlists     | p90 ms       | 2.00 (1.99–2.00) | 2.43 (1.96–5.36) |   +21.5% ~ |
| api-json/playlists     | p99 ms       | 3.23 (3.09–3.29) | 7.28 (3.75–9.99) | +125.4% ❌ |
| api-json/playlists     | req/s        | 6444 (6365–6473) | 4826 (2883–5911) |  -25.1% ❌ |
| api-json/playlists     | RSS peak MiB |    591 (591–591) |    570 (570–570) |   -3.5% ✅ |
| api-json/playlists     | CPU ms/req   | 0.17 (0.17–0.18) | 0.29 (0.24–0.55) |  +70.6% ❌ |
| api-json/history       | p50 ms       | 18.4 (18.2–18.5) | 20.6 (18.9–20.8) |  +11.6% ❌ |
| api-json/history       | p90 ms       | 35.7 (35.7–35.9) | 37.9 (36.1–37.9) |   +6.2% ❌ |
| api-json/history       | p99 ms       | 44.4 (38.6–45.2) | 51.6 (43.0–52.8) |   +16.4% ~ |
| api-json/history       | req/s        |    371 (366–380) |    334 (334–367) |   -10.1% ~ |
| api-json/history       | RSS peak MiB |    591 (591–591) |              563 |   -4.7% ✅ |
| api-json/history       | CPU ms/req   | 2.75 (2.68–2.76) | 3.19 (2.84–3.19) |  +16.0% ❌ |
| api-json/subscriptions | p50 ms       | 6.23 (6.17–6.26) | 6.51 (6.48–6.79) |   +4.5% ❌ |
| api-json/subscriptions | p90 ms       | 12.2 (12.2–12.3) | 12.6 (12.5–12.8) |   +3.3% ❌ |
| api-json/subscriptions | p99 ms       | 15.2 (15.0–15.7) | 17.3 (15.8–17.4) |  +14.0% ❌ |
| api-json/subscriptions | req/s        | 1071 (1068–1074) | 1030 (1004–1042) |   -3.8% ❌ |
| api-json/subscriptions | RSS peak MiB |    592 (592–592) |    574 (573–574) |   -3.0% ✅ |
| api-json/subscriptions | CPU ms/req   | 0.97 (0.96–0.97) | 1.07 (1.06–1.12) |  +10.3% ❌ |
| api-json/auth-feed     | p50 ms       | 47.6 (47.2–47.8) | 54.7 (49.5–58.5) |  +14.9% ❌ |
| api-json/auth-feed     | p90 ms       | 92.5 (91.9–92.7) |   104 (95.3–105) |  +12.5% ❌ |
| api-json/auth-feed     | p99 ms       |   101 (99.8–102) |    149 (107–154) |  +47.4% ❌ |
| api-json/auth-feed     | req/s        |    149 (147–149) |    122 (118–143) |  -17.9% ❌ |
| api-json/auth-feed     | RSS peak MiB |              592 |              574 |   -3.0% ✅ |
| api-json/auth-feed     | CPU ms/req   | 6.81 (6.79–6.87) | 8.15 (7.18–8.52) |  +19.7% ❌ |
| api-json/feed          | p50 ms       |  96.5 (84.4–100) | 93.3 (88.5–99.9) |    -3.3% ~ |
| api-json/feed          | p90 ms       |    131 (120–175) |    166 (150–172) |   +26.3% ~ |
| api-json/feed          | p99 ms       |    204 (181–213) |    206 (203–213) |    +0.7% ~ |
| api-json/feed          | req/s        | 76.6 (73.1–89.1) | 77.7 (73.5–82.0) |    +1.4% ~ |
| api-json/feed          | RSS peak MiB |    593 (593–593) |              575 |   -3.0% ✅ |
| api-json/feed          | CPU ms/req   | 7.99 (7.44–8.43) | 8.21 (8.04–8.53) |    +2.8% ~ |
