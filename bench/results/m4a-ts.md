## m4a-before-ts (ts) → m4a-ts (ts)

- a: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:58:56.896Z, Apple M1, load 7.03 7.99 7.46
- b: b0ea38932b+dirty on ak/m4-db-backups, 2026-12-12T16:59:38.626Z, Apple M1, load 7.34 7.87 7.43
- Cells: median over runs (min–max). Δ = (b − a) / a; ✅/❌ when the ranges don’t overlap, ~ when they do.

| case                     | metric              |                a |                b |         Δ |
| ------------------------ | ------------------- | ---------------: | ---------------: | --------: |
| maintenance/history-page | p50 ms              | 10.4 (9.67–19.9) | 10.7 (9.97–33.0) |   +3.3% ~ |
| maintenance/history-page | p90 ms              | 20.0 (12.2–31.8) | 13.8 (12.8–69.2) |  -31.2% ~ |
| maintenance/history-page | p99 ms              | 27.6 (14.7–69.9) |  20.5 (19.3–109) |  -25.7% ~ |
| maintenance/history-page | req/s               |   143 (78.5–174) |   164 (46.9–177) |  +14.8% ~ |
| maintenance/history-page | RSS peak MiB        |    459 (455–489) |    486 (480–492) |   +5.7% ~ |
| maintenance/history-page | CPU ms/req          | 7.61 (6.36–12.3) | 6.85 (6.17–13.7) |  -10.0% ~ |
| maintenance/history-page | p99 during jobs ms  |    747 (736–902) |   723 (680–1781) |   -3.2% ~ |
| maintenance/history-page | max during jobs ms  |    747 (736–902) |   723 (680–1781) |   -3.2% ~ |
| maintenance/history-page | p99 outside jobs ms | 26.6 (14.3–52.2) |  20.3 (18.9–106) |  -23.9% ~ |
| maintenance/history-page | cache-prune ms      |   743 (736–1032) | 25.4 (16.8–74.1) | -96.6% ✅ |
| maintenance/history-page | db-maintenance ms   |    648 (642–882) |   718 (662–1774) |  +10.9% ~ |
