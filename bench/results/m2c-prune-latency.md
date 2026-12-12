# M2.c: cache-prune and Bun's writers

`engine/examples/prune_latency.rs` on a copy of `bench/.data/template/sousvide.db` (the maintenance scenario's seed) plus 3 idle channels × 100 unreferenced videos. Two readers load a history page every 1 ms and a writer saves a playback position every 2 ms on connections of their own (Bun's PRAGMAs, `busy_timeout` 5000). `engine` runs the engine's job on its database layer; `ts` runs the app's job (`engine/tests/fixtures/prune-ts.ts`) as a separate process. Release build, Apple M1 (8 cores), load average 2.4. Latencies in ms; "during" counts operations that overlap the job, "outside" the second before and after it.

| run | stack  | job ms | longest write lock ms | write txs | writer during: p50 / p99 / max ms | writer outside              | reader during                | reader outside              |
| --- | ------ | -----: | --------------------: | --------: | --------------------------------- | --------------------------- | ---------------------------- | --------------------------- |
| 1   | engine | 1374.2 |                 20.93 |        36 | 0.02 / 27.05 / 27.05 (n=233)      | 0.08 / 0.17 / 20.15 (n=672) | 0.07 / 0.22 / 0.44 (n=1739)  | 0.31 / 0.53 / 5.97 (n=2257) |
| 2   | engine | 1368.6 |                 20.93 |        35 | 0.02 / 26.09 / 27.05 (n=228)      | 0.09 / 0.23 / 21.01 (n=675) | 0.08 / 0.27 / 14.46 (n=1712) | 0.35 / 0.60 / 2.46 (n=2213) |
| 3   | engine | 1354.2 |                 20.75 |        35 | 0.02 / 26.64 / 27.05 (n=225)      | 0.09 / 0.28 / 17.05 (n=671) | 0.07 / 0.34 / 0.43 (n=1718)  | 0.34 / 0.66 / 2.02 (n=2216) |
| 1   | ts     |  788.3 |                     – |         – | 0.04 / 0.09 / 794.74 (n=39)       | 0.09 / 0.18 / 0.39 (n=678)  | 0.06 / 0.21 / 0.32 (n=1144)  | 0.35 / 0.50 / 1.34 (n=2221) |
| 2   | ts     |  791.6 |                     – |         – | 0.04 / 0.11 / 806.44 (n=41)       | 0.09 / 0.19 / 0.48 (n=668)  | 0.06 / 0.22 / 0.46 (n=1142)  | 0.35 / 0.54 / 1.25 (n=2217) |
| 3   | ts     |  790.8 |                     – |         – | 0.03 / 0.12 / 795.50 (n=40)       | 0.09 / 0.16 / 0.38 (n=677)  | 0.05 / 0.22 / 0.44 (n=1147)  | 0.34 / 0.46 / 1.22 (n=2224) |
