## m0-ts (ts) → m0-engine (engine)

- a: 5fea85b017+dirty on rust-experiment, 2026-12-12T02:17:48.779Z, Apple M1, load 4.17 4.24 3.9
- b: 5fea85b017+dirty on rust-experiment, 2026-12-12T02:23:54.659Z, Apple M1, load 3.11 3.47 3.62
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                 a |                b |         Δ |
| ------------------------ | ------------------- | ----------------: | ---------------: | --------: |
| pages/home               | p50 ms              |  1.43 (1.42–1.44) | 1.52 (1.51–1.54) |  +6.3% ❌ |
| pages/home               | p90 ms              |  1.67 (1.61–1.76) | 1.76 (1.70–1.79) |   +5.4% ~ |
| pages/home               | p99 ms              |  3.16 (3.13–3.30) | 3.08 (3.02–3.14) |   -2.5% ~ |
| pages/home               | req/s               |     657 (643–663) |    621 (612–633) |  -5.5% ❌ |
| pages/home               | RSS peak MiB        |     402 (379–407) |    334 (329–335) | -17.0% ✅ |
| pages/home               | CPU ms/req          |  1.53 (1.43–1.56) | 1.64 (1.51–1.67) |   +7.2% ~ |
| pages/watch              | p50 ms              |  1.96 (1.94–1.96) | 2.12 (2.11–2.12) |  +8.2% ❌ |
| pages/watch              | p90 ms              |  2.16 (2.15–2.22) | 2.41 (2.32–2.53) | +11.6% ❌ |
| pages/watch              | p99 ms              |  7.56 (6.05–8.15) | 7.18 (6.32–8.61) |   -5.0% ~ |
| pages/watch              | req/s               |     481 (472–484) |    444 (438–447) |  -7.7% ❌ |
| pages/watch              | RSS peak MiB        |     500 (437–524) |    441 (379–502) |  -11.9% ~ |
| pages/watch              | CPU ms/req          |  2.15 (2.15–2.22) | 2.35 (2.28–2.37) |  +9.3% ❌ |
| pages/history            | p50 ms              |  4.60 (4.43–4.79) | 4.74 (4.65–4.86) |   +3.0% ~ |
| pages/history            | p90 ms              |  6.05 (5.81–6.46) | 6.04 (5.53–6.42) |   -0.2% ~ |
| pages/history            | p99 ms              |  8.52 (7.05–10.8) | 8.76 (7.78–9.54) |   +2.8% ~ |
| pages/history            | req/s               |     191 (190–200) |    190 (181–197) |   -0.7% ~ |
| pages/history            | RSS peak MiB        |     555 (549–574) |    540 (535–552) |   -2.8% ~ |
| pages/history            | CPU ms/req          |  5.46 (5.37–6.15) | 5.88 (5.67–6.16) |   +7.7% ~ |
| pages/latest             | p50 ms              |  14.0 (14.0–14.3) | 14.2 (14.1–14.3) |   +1.2% ~ |
| pages/latest             | p90 ms              |  15.9 (15.9–16.1) | 15.9 (15.7–16.3) |   -0.3% ~ |
| pages/latest             | p99 ms              |  18.6 (17.0–23.9) | 17.5 (16.8–17.8) |   -6.2% ~ |
| pages/latest             | req/s               |  68.6 (68.3–69.1) | 68.3 (68.2–69.2) |   -0.4% ~ |
| pages/latest             | RSS peak MiB        |     590 (583–590) |    573 (570–575) |  -2.9% ✅ |
| pages/latest             | CPU ms/req          |  15.1 (14.8–15.2) | 15.4 (15.1–15.5) |   +1.9% ~ |
| api-json/playlists       | p50 ms              |  1.04 (1.03–1.04) | 1.06 (1.04–1.06) |   +1.9% ~ |
| api-json/playlists       | p90 ms              |  2.00 (1.98–2.01) | 1.94 (1.90–1.94) |  -3.0% ✅ |
| api-json/playlists       | p99 ms              |  3.04 (3.00–3.22) | 3.52 (3.47–3.59) | +15.8% ❌ |
| api-json/playlists       | req/s               |  6509 (6383–6512) | 6076 (6056–6180) |  -6.6% ❌ |
| api-json/playlists       | RSS peak MiB        |               590 |    576 (576–576) |  -2.4% ✅ |
| api-json/playlists       | CPU ms/req          |  0.17 (0.17–0.18) | 0.24 (0.23–0.25) | +41.2% ❌ |
| api-json/history         | p50 ms              |  18.3 (18.1–18.5) | 18.3 (18.3–18.4) |   -0.1% ~ |
| api-json/history         | p90 ms              |  35.9 (35.6–36.0) | 35.9 (35.5–35.9) |    0.0% ~ |
| api-json/history         | p99 ms              |  40.1 (38.7–40.5) | 38.5 (38.5–39.1) |   -3.8% ~ |
| api-json/history         | req/s               |     376 (372–380) |    378 (376–381) |   +0.7% ~ |
| api-json/history         | RSS peak MiB        |               591 |              577 |  -2.4% ✅ |
| api-json/history         | CPU ms/req          |  2.73 (2.71–2.74) | 2.81 (2.77–2.83) |  +2.9% ❌ |
| api-json/subscriptions   | p50 ms              |  6.11 (6.11–6.12) | 6.24 (6.20–6.30) |  +2.1% ❌ |
| api-json/subscriptions   | p90 ms              |  12.0 (12.0–12.1) | 12.2 (12.1–12.2) |  +1.1% ❌ |
| api-json/subscriptions   | p99 ms              |  14.1 (14.1–14.1) | 14.1 (14.1–14.2) |  +0.5% ❌ |
| api-json/subscriptions   | req/s               |  1106 (1101–1110) | 1090 (1086–1097) |  -1.4% ❌ |
| api-json/subscriptions   | RSS peak MiB        |     593 (593–593) |    577 (577–577) |  -2.6% ✅ |
| api-json/subscriptions   | CPU ms/req          |  0.95 (0.95–0.96) | 1.03 (1.01–1.03) |  +8.4% ❌ |
| api-json/auth-feed       | p50 ms              |  47.1 (46.9–47.1) | 48.1 (48.0–48.4) |  +2.2% ❌ |
| api-json/auth-feed       | p90 ms              |  91.0 (90.6–91.7) | 92.3 (92.3–92.5) |  +1.5% ❌ |
| api-json/auth-feed       | p99 ms              |    100 (99.6–101) |    103 (102–103) |  +2.6% ❌ |
| api-json/auth-feed       | req/s               |     150 (149–150) |    147 (147–148) |  -1.9% ❌ |
| api-json/auth-feed       | RSS peak MiB        |               593 |    578 (578–578) |  -2.5% ✅ |
| api-json/auth-feed       | CPU ms/req          |  6.79 (6.72–6.81) | 6.97 (6.95–7.05) |  +2.7% ❌ |
| api-json/feed            | p50 ms              |  92.6 (81.3–97.8) | 92.9 (80.8–97.3) |   +0.3% ~ |
| api-json/feed            | p90 ms              |     140 (127–163) |    162 (141–171) |  +15.6% ~ |
| api-json/feed            | p99 ms              |     192 (177–204) |    195 (176–203) |   +1.3% ~ |
| api-json/feed            | req/s               |  79.3 (75.8–91.7) | 79.1 (75.5–91.7) |   -0.3% ~ |
| api-json/feed            | RSS peak MiB        |     593 (593–593) |    579 (579–579) |  -2.4% ✅ |
| api-json/feed            | CPU ms/req          |  7.82 (7.12–8.23) | 7.99 (7.32–8.31) |   +2.2% ~ |
| media/ceiling-8mib       | p50 ms              |  13.8 (12.8–14.7) | 13.9 (13.7–14.1) |   +0.5% ~ |
| media/ceiling-8mib       | p90 ms              |  23.7 (19.6–25.5) | 26.3 (25.9–27.1) | +11.0% ❌ |
| media/ceiling-8mib       | p99 ms              |  29.3 (23.5–33.1) | 31.5 (28.6–35.8) |   +7.4% ~ |
| media/ceiling-8mib       | req/s               |     533 (514–556) |    496 (492–511) |  -6.8% ❌ |
| media/ceiling-8mib       | MiB/s               |  4261 (4108–4444) | 3971 (3933–4087) |  -6.8% ❌ |
| media/ceiling-8mib       | TTFB p50 ms         |  9.69 (5.98–11.5) | 11.5 (11.0–11.8) |  +19.1% ~ |
| media/ceiling-8mib       | TTFB p99 ms         |  25.0 (9.50–26.4) | 27.7 (26.2–27.8) |  +10.7% ~ |
| media/ceiling-8mib       | RSS peak MiB        |     593 (593–593) |    579 (579–579) |  -2.4% ✅ |
| media/ceiling-8mib       | CPU ms/req          |  0.01 (0.00–0.03) | 0.01 (0.01–0.04) |    0.0% ~ |
| media/proxy-8mib         | p50 ms              |  35.3 (35.2–36.4) | 37.8 (37.8–38.2) |  +7.1% ❌ |
| media/proxy-8mib         | p90 ms              |  42.4 (40.8–42.6) | 44.2 (44.0–45.1) |  +4.3% ❌ |
| media/proxy-8mib         | p99 ms              |  48.7 (48.1–49.3) | 49.8 (49.3–52.7) |   +2.3% ~ |
| media/proxy-8mib         | req/s               |     224 (217–224) |    208 (208–209) |  -7.2% ❌ |
| media/proxy-8mib         | MiB/s               |  1794 (1738–1794) | 1665 (1660–1670) |  -7.2% ❌ |
| media/proxy-8mib         | TTFB p50 ms         |  27.4 (27.1–28.3) | 29.4 (29.4–29.5) |  +7.3% ❌ |
| media/proxy-8mib         | TTFB p99 ms         |  36.5 (36.0–38.1) | 39.3 (39.1–39.5) |  +7.8% ❌ |
| media/proxy-8mib         | RSS peak MiB        |     745 (745–745) |    772 (768–791) |  +3.6% ❌ |
| media/proxy-8mib         | CPU ms/req          |  4.95 (4.91–5.22) | 7.89 (7.78–7.95) | +59.4% ❌ |
| media/videoplayback-8mib | p50 ms              |  35.5 (35.4–35.7) | 38.0 (37.7–38.0) |  +7.0% ❌ |
| media/videoplayback-8mib | p90 ms              |  41.2 (41.1–42.4) | 44.0 (42.8–44.4) |  +6.6% ❌ |
| media/videoplayback-8mib | p99 ms              |  51.0 (47.4–51.4) | 51.5 (49.3–53.2) |   +1.0% ~ |
| media/videoplayback-8mib | req/s               |     223 (221–224) |    209 (207–210) |  -6.2% ❌ |
| media/videoplayback-8mib | MiB/s               |  1780 (1770–1789) | 1670 (1652–1677) |  -6.2% ❌ |
| media/videoplayback-8mib | TTFB p50 ms         |  27.5 (27.4–27.7) | 29.7 (29.6–29.8) |  +7.8% ❌ |
| media/videoplayback-8mib | TTFB p99 ms         |  37.6 (36.0–38.2) | 39.2 (38.9–41.0) |  +4.3% ❌ |
| media/videoplayback-8mib | RSS peak MiB        |               746 |    791 (791–791) |  +6.1% ❌ |
| media/videoplayback-8mib | CPU ms/req          |  4.97 (4.94–5.02) | 7.82 (7.79–8.02) | +57.3% ❌ |
| media/proxy-ttfb         | p50 ms              |  0.29 (0.29–0.30) | 0.35 (0.35–0.36) | +20.7% ❌ |
| media/proxy-ttfb         | p90 ms              |  0.34 (0.34–0.37) | 0.41 (0.40–0.41) | +20.6% ❌ |
| media/proxy-ttfb         | p99 ms              |  0.71 (0.68–0.72) | 0.76 (0.76–0.80) |  +7.0% ❌ |
| media/proxy-ttfb         | req/s               |  3118 (3036–3125) | 2619 (2598–2623) | -16.0% ❌ |
| media/proxy-ttfb         | MiB/s               |     195 (190–195) |    164 (162–164) | -16.0% ❌ |
| media/proxy-ttfb         | TTFB p50 ms         |              0.29 |             0.35 | +20.7% ❌ |
| media/proxy-ttfb         | TTFB p99 ms         |  0.70 (0.66–0.71) | 0.76 (0.75–0.79) |  +8.6% ❌ |
| media/proxy-ttfb         | RSS peak MiB        |               746 |              792 |  +6.2% ❌ |
| media/proxy-ttfb         | CPU ms/req          |  0.24 (0.24–0.25) | 0.29 (0.29–0.31) | +20.8% ❌ |
| images/vi                | p50 ms              |  0.90 (0.89–0.91) | 1.10 (1.10–1.11) | +22.2% ❌ |
| images/vi                | p90 ms              |  1.11 (1.07–1.12) | 1.40 (1.38–1.43) | +26.1% ❌ |
| images/vi                | p99 ms              |  3.03 (3.03–3.04) | 3.35 (3.29–3.37) | +10.6% ❌ |
| images/vi                | req/s               |  8271 (8165–8383) | 6788 (6753–6881) | -17.9% ❌ |
| images/vi                | MiB/s               |     358 (354–363) |    294 (292–298) | -18.1% ❌ |
| images/vi                | RSS peak MiB        |     749 (749–749) |              795 |  +6.2% ❌ |
| images/vi                | CPU ms/req          |  0.17 (0.16–0.17) | 0.26 (0.25–0.26) | +52.9% ❌ |
| images/transform-cold    | p50 ms              |  15.2 (15.2–15.3) | 15.5 (15.4–15.5) |  +1.6% ❌ |
| images/transform-cold    | p90 ms              |  16.8 (16.7–16.9) | 18.0 (16.7–18.1) |   +7.2% ~ |
| images/transform-cold    | p99 ms              |  18.9 (18.8–19.6) | 31.0 (20.4–33.1) | +63.4% ❌ |
| images/transform-cold    | req/s               |     259 (257–260) |    248 (244–255) |  -4.3% ❌ |
| images/transform-cold    | RSS peak MiB        |     834 (833–834) |    880 (879–880) |  +5.4% ❌ |
| images/transform-cold    | CPU ms/req          |  16.7 (16.6–16.7) | 17.1 (16.8–17.2) |  +2.6% ❌ |
| images/transform-warm    | p50 ms              |  0.75 (0.75–0.76) | 0.89 (0.88–0.98) | +18.7% ❌ |
| images/transform-warm    | p90 ms              |  1.08 (1.07–1.10) | 1.18 (1.15–1.96) |  +9.3% ❌ |
| images/transform-warm    | p99 ms              |  2.69 (2.67–2.69) | 3.03 (3.00–5.52) | +12.6% ❌ |
| images/transform-warm    | req/s               | 9976 (9943–10063) | 8584 (6371–8636) | -14.0% ❌ |
| images/transform-warm    | RSS peak MiB        |               848 |              888 |  +4.8% ❌ |
| images/transform-warm    | CPU ms/req          |  0.15 (0.14–0.15) | 0.21 (0.21–0.27) | +40.0% ❌ |
| maintenance/history-page | p50 ms              |  8.49 (8.47–8.63) | 8.63 (8.61–8.70) |   +1.6% ~ |
| maintenance/history-page | p90 ms              |  11.1 (11.0–11.2) | 11.3 (11.2–11.4) |  +1.3% ❌ |
| maintenance/history-page | p99 ms              |  12.4 (12.4–13.0) | 13.2 (12.7–13.6) |   +6.3% ~ |
| maintenance/history-page | req/s               |     188 (125–189) |    184 (124–185) |   -2.0% ~ |
| maintenance/history-page | RSS peak MiB        |     865 (860–932) |    972 (904–973) |  +12.4% ~ |
| maintenance/history-page | CPU ms/req          |  5.67 (5.65–8.41) | 5.92 (5.88–8.64) |   +4.4% ~ |
| maintenance/history-page | p99 during jobs ms  |  1022 (1020–4046) | 1031 (1020–4024) |   +0.9% ~ |
| maintenance/history-page | max during jobs ms  |  1022 (1020–4046) | 1031 (1020–4024) |   +0.9% ~ |
| maintenance/history-page | p99 outside jobs ms |  12.3 (12.2–12.7) | 12.8 (12.5–13.1) |   +4.5% ~ |
| maintenance/history-page | cache-prune ms      |    725 (722–4046) |   747 (720–4011) |   +3.0% ~ |
| maintenance/history-page | db-maintenance ms   |  1015 (1014–1039) | 1011 (1009–1031) |   -0.3% ~ |
