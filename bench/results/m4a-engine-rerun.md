## m4a-before-engine (engine) → m4a-engine-rerun (engine)

- a: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:37:32.722Z, Apple M1, load 8.09 7.07 4.9
- b: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:57:55.614Z, Apple M1, load 7.67 8.32 7.53
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                a |                b |         Δ |
| ------------------------ | ------------------- | ---------------: | ---------------: | --------: |
| maintenance/history-page | p50 ms              | 10.8 (10.3–16.9) | 13.4 (10.5–13.8) |  +24.5% ~ |
| maintenance/history-page | p90 ms              | 13.8 (13.3–23.6) | 21.0 (18.2–24.4) |  +51.7% ~ |
| maintenance/history-page | p99 ms              | 19.2 (18.6–41.4) | 47.3 (34.5–60.7) | +145.9% ~ |
| maintenance/history-page | req/s               |    176 (110–181) |    135 (124–147) |  -23.5% ~ |
| maintenance/history-page | RSS peak MiB        |    440 (383–441) |    427 (304–436) |   -2.8% ~ |
| maintenance/history-page | CPU ms/req          | 6.92 (6.78–11.0) | 9.16 (7.27–9.17) |  +32.4% ~ |
| maintenance/history-page | p99 during jobs ms  | 19.1 (17.7–42.5) |  38.9 (29.0–212) | +103.5% ~ |
| maintenance/history-page | max during jobs ms  | 23.8 (20.3–47.4) |  41.1 (30.8–234) |  +73.1% ~ |
| maintenance/history-page | p99 outside jobs ms | 19.2 (18.6–38.8) | 49.8 (36.1–58.2) | +158.9% ~ |
| maintenance/history-page | cache-prune ms      | 1520 (1335–2472) |    117 (106–120) | -92.3% ✅ |
| maintenance/history-page | db-maintenance ms   |    656 (649–963) |   925 (924–1071) |  +41.1% ~ |
