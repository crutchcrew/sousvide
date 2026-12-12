## m1a-ts (ts) → m1a-engine (engine)

- a: 5c6461854b+dirty on ak/rust-media-proxy, 2026-12-12T03:26:21.200Z, Apple M1, load 3.96 5.38 5.72
- b: 5c6461854b+dirty on ak/rust-media-proxy, 2026-12-12T03:27:48.820Z, Apple M1, load 3.74 4.98 5.53
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric       |                a |                b |          Δ |
| ------------------------ | ------------ | ---------------: | ---------------: | ---------: |
| media/ceiling-8mib       | p50 ms       | 14.4 (13.5–14.5) | 15.1 (14.9–15.6) |   +4.4% ❌ |
| media/ceiling-8mib       | p90 ms       | 27.8 (25.5–27.8) | 28.4 (28.1–28.4) |   +2.2% ❌ |
| media/ceiling-8mib       | p99 ms       | 40.3 (35.6–45.7) | 40.2 (36.6–41.3) |    -0.4% ~ |
| media/ceiling-8mib       | req/s        |    473 (467–478) |    454 (450–462) |   -4.0% ❌ |
| media/ceiling-8mib       | MiB/s        | 3783 (3737–3820) | 3631 (3601–3698) |   -4.0% ❌ |
| media/ceiling-8mib       | TTFB p50 ms  | 11.9 (10.3–11.9) | 10.6 (8.31–10.8) |   -11.6% ~ |
| media/ceiling-8mib       | TTFB p99 ms  | 33.1 (29.3–33.5) | 27.0 (21.2–28.9) |  -18.5% ✅ |
| media/ceiling-8mib       | RSS peak MiB |    325 (325–325) |    304 (303–304) |   -6.5% ✅ |
| media/ceiling-8mib       | CPU ms/req   | 0.02 (0.01–0.03) | 0.02 (0.01–0.03) |     0.0% ~ |
| media/proxy-8mib         | p50 ms       | 36.3 (36.1–37.4) | 20.1 (19.7–20.3) |  -44.7% ✅ |
| media/proxy-8mib         | p90 ms       | 43.6 (42.3–44.8) | 35.0 (34.8–35.8) |  -19.7% ✅ |
| media/proxy-8mib         | p99 ms       | 56.4 (51.8–56.8) | 42.1 (40.9–42.3) |  -25.3% ✅ |
| media/proxy-8mib         | req/s        |    212 (208–217) |    352 (347–354) |  +66.0% ✅ |
| media/proxy-8mib         | MiB/s        | 1694 (1664–1734) | 2812 (2774–2829) |  +66.0% ✅ |
| media/proxy-8mib         | TTFB p50 ms  | 28.5 (28.2–29.5) | 14.6 (14.4–14.8) |  -48.9% ✅ |
| media/proxy-8mib         | TTFB p99 ms  | 41.5 (38.7–43.5) | 36.5 (35.7–36.6) |  -12.0% ✅ |
| media/proxy-8mib         | RSS peak MiB |    472 (472–472) |    323 (320–324) |  -31.5% ✅ |
| media/proxy-8mib         | CPU ms/req   | 5.20 (5.05–5.46) | 4.59 (4.59–4.62) |  -11.7% ✅ |
| media/videoplayback-8mib | p50 ms       | 36.1 (36.0–36.2) | 19.4 (19.2–20.1) |  -46.3% ✅ |
| media/videoplayback-8mib | p90 ms       | 42.5 (42.0–42.7) | 34.0 (33.8–35.0) |  -19.8% ✅ |
| media/videoplayback-8mib | p99 ms       | 51.3 (50.6–51.9) | 41.0 (39.7–42.5) |  -20.0% ✅ |
| media/videoplayback-8mib | req/s        |    217 (202–218) |    365 (351–366) |  +68.1% ✅ |
| media/videoplayback-8mib | MiB/s        | 1737 (1615–1744) | 2921 (2808–2927) |  +68.1% ✅ |
| media/videoplayback-8mib | TTFB p50 ms  | 28.1 (28.1–28.3) | 14.2 (14.1–14.6) |  -49.6% ✅ |
| media/videoplayback-8mib | TTFB p99 ms  | 37.7 (36.8–38.3) | 35.5 (34.5–36.5) |   -6.0% ✅ |
| media/videoplayback-8mib | RSS peak MiB |    478 (477–499) |    345 (323–373) |  -27.7% ✅ |
| media/videoplayback-8mib | CPU ms/req   | 5.13 (5.11–5.42) | 4.59 (4.52–4.97) |  -10.5% ✅ |
| media/proxy-ttfb         | p50 ms       | 0.38 (0.36–0.39) | 0.18 (0.17–0.18) |  -52.6% ✅ |
| media/proxy-ttfb         | p90 ms       | 0.49 (0.47–0.50) | 0.23 (0.23–0.24) |  -53.1% ✅ |
| media/proxy-ttfb         | p99 ms       | 0.94 (0.94–1.64) | 0.53 (0.52–0.53) |  -43.6% ✅ |
| media/proxy-ttfb         | req/s        | 2414 (2317–2462) | 5196 (5195–5242) | +115.3% ✅ |
| media/proxy-ttfb         | MiB/s        |    151 (145–154) |    325 (325–328) | +115.3% ✅ |
| media/proxy-ttfb         | TTFB p50 ms  | 0.38 (0.36–0.39) |             0.17 |  -55.3% ✅ |
| media/proxy-ttfb         | TTFB p99 ms  | 0.94 (0.93–1.64) | 0.51 (0.51–0.52) |  -45.7% ✅ |
| media/proxy-ttfb         | RSS peak MiB |    484 (482–484) |              328 |  -32.1% ✅ |
| media/proxy-ttfb         | CPU ms/req   | 0.31 (0.30–0.33) |             0.07 |  -77.4% ✅ |
