## m3a-ts (ts) → m3a-engine (engine)

- a: 0cb03d24ad+dirty on ak/rust-api-foundation-pilot, 2026-12-12T06:38:29.236Z, Apple M1, load 2.01 1.95 1.88
- b: 0cb03d24ad+dirty on ak/rust-api-foundation-pilot, 2026-12-12T06:39:12.301Z, Apple M1, load 2.52 2.11 1.94
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                   | metric       |                a |                   b |          Δ |
| ---------------------- | ------------ | ---------------: | ------------------: | ---------: |
| api-areas/hidden-read  | p50 ms       | 3.30 (3.21–3.31) |    0.55 (0.55–0.56) |  -83.3% ✅ |
| api-areas/hidden-read  | p90 ms       | 6.26 (6.12–6.30) |    0.97 (0.97–1.00) |  -84.5% ✅ |
| api-areas/hidden-read  | p99 ms       | 7.98 (7.96–8.03) |    3.23 (3.23–3.46) |  -59.5% ✅ |
| api-areas/hidden-read  | req/s        | 2117 (2113–2141) | 12031 (11683–12039) | +468.3% ✅ |
| api-areas/hidden-read  | RSS peak MiB |    404 (366–405) |       341 (332–341) |  -15.5% ✅ |
| api-areas/hidden-read  | CPU ms/req   | 0.50 (0.50–0.55) |    0.52 (0.51–0.53) |    +4.0% ~ |
| api-areas/hidden-write | p50 ms       | 0.64 (0.63–0.64) |                0.30 |  -53.1% ✅ |
| api-areas/hidden-write | p90 ms       | 1.22 (1.21–1.23) |    0.45 (0.45–0.46) |  -63.1% ✅ |
| api-areas/hidden-write | p99 ms       | 4.32 (4.14–4.33) |    1.87 (1.85–1.89) |  -56.7% ✅ |
| api-areas/hidden-write | req/s        | 9294 (9196–9295) | 23419 (23296–23595) | +152.0% ✅ |
| api-areas/hidden-write | RSS peak MiB |              408 |                 342 |  -16.3% ✅ |
| api-areas/hidden-write | CPU ms/req   |             0.12 |                0.14 |  +16.7% ❌ |
