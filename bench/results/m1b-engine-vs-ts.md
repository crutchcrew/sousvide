## m1b-ts (ts) → m1b-engine (engine)

- a: a627db9506 on ak/rust-image-routes, 2026-12-12T03:21:11.936Z, Apple M1, load 8.78 6.81 6.17
- b: a627db9506+dirty on ak/rust-image-routes, 2026-12-12T03:22:06.324Z, Apple M1, load 6.56 6.57 6.12
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                  | metric       |                a |                   b |          Δ |
| --------------------- | ------------ | ---------------: | ------------------: | ---------: |
| images/vi             | p50 ms       |             0.89 |    0.27 (0.26–0.29) |  -69.7% ✅ |
| images/vi             | p90 ms       | 1.16 (1.15–1.17) |    0.43 (0.40–0.47) |  -62.9% ✅ |
| images/vi             | p99 ms       | 2.97 (2.96–4.35) |    0.75 (0.71–0.81) |  -74.7% ✅ |
| images/vi             | req/s        | 8050 (7775–8098) | 26878 (25299–28171) | +233.9% ✅ |
| images/vi             | MiB/s        |    349 (337–351) |    1135 (1070–1189) | +225.3% ✅ |
| images/vi             | RSS peak MiB |    506 (495–508) |       299 (298–299) |  -41.0% ✅ |
| images/vi             | CPU ms/req   |             0.17 |    0.08 (0.07–0.08) |  -52.9% ✅ |
| images/transform-cold | p50 ms       | 15.5 (15.4–16.0) |    13.1 (12.7–13.2) |  -15.2% ✅ |
| images/transform-cold | p90 ms       | 18.5 (17.0–20.2) |    15.2 (13.3–15.3) |  -17.7% ✅ |
| images/transform-cold | p99 ms       | 24.3 (21.5–27.9) |    18.5 (15.0–21.9) |   -24.0% ~ |
| images/transform-cold | req/s        |    248 (238–256) |       296 (292–313) |  +19.1% ✅ |
| images/transform-cold | RSS peak MiB |    606 (600–610) |       327 (327–328) |  -46.0% ✅ |
| images/transform-cold | CPU ms/req   | 17.1 (16.7–17.4) |    16.5 (16.4–16.7) |   -3.4% ✅ |
| images/transform-warm | p50 ms       | 0.78 (0.77–0.80) |    0.20 (0.19–0.20) |  -74.4% ✅ |
| images/transform-warm | p90 ms       | 1.08 (1.07–1.14) |    0.28 (0.27–0.29) |  -74.1% ✅ |
| images/transform-warm | p99 ms       | 3.11 (2.93–4.47) |    0.42 (0.40–0.47) |  -86.5% ✅ |
| images/transform-warm | req/s        | 9722 (8920–9767) | 38197 (37356–38971) | +292.9% ✅ |
| images/transform-warm | RSS peak MiB |    627 (627–627) |       348 (348–348) |  -44.5% ✅ |
| images/transform-warm | CPU ms/req   | 0.15 (0.15–0.16) |                0.09 |  -40.0% ✅ |
