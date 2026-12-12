## m4a-before-engine (engine) → m4a-engine (engine)

- a: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:37:32.722Z, Apple M1, load 8.09 7.07 4.9
- b: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:56:49.296Z, Apple M1, load 6.06 8.26 7.45
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                a |                b |          Δ |
| ------------------------ | ------------------- | ---------------: | ---------------: | ---------: |
| maintenance/history-page | p50 ms              | 10.8 (10.3–16.9) | 11.9 (10.4–12.6) |   +10.8% ~ |
| maintenance/history-page | p90 ms              | 13.8 (13.3–23.6) | 26.2 (18.9–31.7) |   +89.2% ~ |
| maintenance/history-page | p99 ms              | 19.2 (18.6–41.4) | 69.5 (49.8–76.2) | +261.2% ❌ |
| maintenance/history-page | req/s               |    176 (110–181) |    127 (112–158) |   -28.0% ~ |
| maintenance/history-page | RSS peak MiB        |    440 (383–441) |    470 (464–470) |   +7.0% ❌ |
| maintenance/history-page | CPU ms/req          | 6.92 (6.78–11.0) | 8.22 (7.05–8.60) |   +18.8% ~ |
| maintenance/history-page | p99 during jobs ms  | 19.1 (17.7–42.5) | 39.4 (28.7–63.3) |  +106.4% ~ |
| maintenance/history-page | max during jobs ms  | 23.8 (20.3–47.4) | 39.9 (29.2–66.7) |   +67.7% ~ |
| maintenance/history-page | p99 outside jobs ms | 19.2 (18.6–38.8) | 71.5 (49.8–78.6) | +271.5% ❌ |
| maintenance/history-page | cache-prune ms      | 1520 (1335–2472) |   125 (94.3–129) |  -91.8% ✅ |
| maintenance/history-page | db-maintenance ms   |    656 (649–963) |    935 (930–954) |   +42.6% ~ |
