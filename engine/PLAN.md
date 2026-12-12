# sousvide-engine: milestone plan (experimental, branch `rust-experiment`)

The background and the reasons for this design are in `research/rust-hybrid-backend.md`. This file
is the working contract for everyone (people and agents) building on `rust-experiment`.

## Ground rules

- **Stealth work.** Never open a pull request, issue, discussion or comment for this work, and never
  push. The coordinator merges your branch into `rust-experiment` locally and pushes it.
- **Commit on your own branch, then report.** Commit there with Conventional Commit messages
  (`feat(engine): …`, `perf(bench): …`), and report the branch name and final SHA. Don't rewrite
  `rust-experiment`.
- **Lint policy.** Rust follows the policy in `engine/Cargo.toml` (`[lints]`):
  - Never use a bare `#[allow]`. Where a lint is wrong for an item, use
    `#[expect(<lint>, reason = "…")]`.
  - TS still follows AGENTS.md: fix the code, and where a suppression is unavoidable, scope it to
    one line and give the reason.
- **Checks before you report:**
  - Rust: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` and
    `cargo test --locked` in `engine/`.
  - Any TS you touched: `bun run check` and `bun run test` from the repo root.
- **The TS app must keep working on its own.** `bun run dev` and `bun src/start.ts` without the
  engine still serve every feature. The engine takes over a feature only when it runs in front.
- **Toolchain.** Rust is pinned by `engine/rust-toolchain.toml`. Run `source ~/.cargo/env` in each
  shell.
- **Shared machine.** 8 cores and 16 GB. Build with `cargo build -j4`, and use only the ports
  assigned to you in your task. Don't run long benchmarks unless your task says to; the coordinator
  runs the official benchmarks at each milestone gate.

## Architecture (fixed decisions)

- **Topology.** `sousvide-engine` (Rust: axum 0.8, tokio, hyper 1, reqwest, rusqlite) is the
  process the container starts and the only public listener.
  - It spawns the Bun/Astro server (`bun src/start.ts` in `packages/app`) as a child on a loopback
    port, supervises it, and reverse-proxies every route it doesn't own to it.
  - Pages, `/_astro/*`, `/_server-islands/*` and docs always go to Astro.
- **Configuration.** The engine reads the same `SOUSVIDE_*` variables as `src/server/config.ts` and
  must reject invalid values the same way. It derives the child's environment:
  - `HOST=127.0.0.1` and an internal `PORT` (`SOUSVIDE_WEB_PORT`, default `7677`);
  - no TLS, because the engine terminates it;
  - trust for the engine as its proxy;
  - `SOUSVIDE_ENGINE_SECRET`, a random value per boot;
  - `SOUSVIDE_ENGINE_OWNS`, a comma list of the features the engine has taken over.
- **Internal trust.**
  - Every forwarded request carries `X-Sousvide-Engine: <secret>`, `X-Forwarded-For: <client ip>`
    (derived with the same `SOUSVIDE_TRUST_PROXY` rules as `src/server/client-address.ts`) and
    `X-Forwarded-Proto`.
  - Under the engine, the Bun side trusts those headers only when the secret matches.
- **Feature flags on the Bun side.** `engineOwns('<feature>')` reads `SOUSVIDE_ENGINE_OWNS`. Code
  that the engine replaced (a job, a migration run) checks it and stands down. Feature names:
  - `proxy`: media byte routes
  - `images`
  - `migrations`
  - `jobs:<job-name>`
  - `api:<area>`
- **Metrics.** `/metrics` on the engine serves the engine's own series plus the child's series, which
  the engine scrapes internally. Names that exist today stay **identical**, because
  `deploy/grafana-dashboard.json` and `deploy/prometheus-alerts.yml` use them. `/healthz` and
  `/readyz` keep their current meaning.
- **Upstream override, for benchmarks and tests only.** `SOUSVIDE_UPSTREAM_OVERRIDE` maps upstream
  hosts to a local base URL, so benchmarks run without YouTube. Both stacks must honour it, and only
  when `SOUSVIDE_BENCH=1`; it is ignored otherwise.
- **Process model in Docker.** The image runs `tini -- sousvide-engine`. `SOUSVIDE_ENGINE=off` runs
  the old `bun src/start.ts` directly, as an escape hatch.

## Milestones

Each milestone ends with a merge into `rust-experiment`, the benchmark gate in `bench/` (TS baseline
against the engine stack, on the same machine, back to back), a local image build, and a pushed tag
`v0.1.2-rust.<N>`. A milestone that loses on its target metrics isn't tagged until it's fixed.

### M0: foundation (no tag of its own; ships with M1)

- **M0.a Front door.**
  - Engine config parity.
  - Supervision of the Bun child: spawn, readiness wait, restart with backoff, ordered SIGTERM drain.
  - A streaming reverse proxy for everything.
  - TLS (rustls) and `SOUSVIDE_HTTP_REDIRECT_PORT`.
  - HSTS and the security headers the TS side adds for non-HTML.
  - Merged `/metrics`; `/healthz` and `/readyz`.
  - Dockerfile: a Rust build stage plus tini.
- **M0.b Benchmark harness.**
  - `bench/` with a mock upstream (googlevideo bytes, ytimg images).
  - `SOUSVIDE_UPSTREAM_OVERRIDE` on the TS side.
  - Scenarios: page latency (reuse `perf/`), media proxy throughput and time to first byte, image
    transform latency, request latency while DB maintenance jobs run, RSS and CPU.
  - One command compares stacks and writes `bench/results/<label>.json` plus a markdown diff.
- **M0.c Shared primitives (Rust library modules with parity fixtures generated by the TS code):**
  - HS256 access-token verification, matching `src/server/auth/tokens.ts`: keys from
    `SOUSVIDE_AUTH_SECRETS` / the `auth-secret` file, and `kid`;
  - the playback ticket and signed media URLs;
  - client-address and trust-proxy rules;
  - the per-user and per-IP limits and proxy quota primitives.
- **Gate:** pass-through adds no more than 5% p50 and 10% p99 to page latency, the e2e suite is
  green behind the engine, and the image builds.
- **Result (2026-12-11, `bench/results/m0-engine.md`):** p99 within budget everywhere. p50 is
  +0.09 ms on home and +0.16 ms on watch (+6–8%), the cost of one loopback hop. Media and images
  lose 7–18% while their bytes are copied twice. A foundation can't show a gain on its own, so M0
  ships together with M1 under the first tag.

### M1: bytes in Rust (tag `v0.1.2-rust.1`, together with M0)

- **M1.a Media proxy.**
  - Routes: `/player/proxy/*`, `/videoplayback`, `/sb/*`, `/player/:id/live/:itag/:sq`, and
    storyboard and AirPlay byte routes where they are pure relays.
  - Port exactly: the allow-list, Range handling, ticket gate, quotas and logging.
  - Feature `proxy`.
- **M1.b Images.**
  - Routes: `/_image` (Astro's query format and `remotePatterns`), `/vi/*`, `/ggpht/*`, `/img/*`,
    `/avatars/*`.
  - Port the disk cache with its ownership rules; libvips or image + fast_image_resize + lossy WebP.
  - Feature `images`.
  - **Result (2026-12-11, `bench/results/m1b-engine.md` against `m0-ts`, and
    `m1b-engine-vs-ts.md` against TS in the same session, load average 6–9 on 8 cores):** `/vi`
    and cached transforms serve 3–4× the requests at a quarter of the p99 or less and about half
    the CPU per request. Cold transforms (image + fast_image_resize + libwebp, compared with sharp's
    libvips output and speed; no libvips binding, which the static musl build would have to carry)
    serve 14–19% more requests, with p50 and p90 down and p99 equal or better. Peak RSS is 41–61%
    lower.
- **Gate:** media throughput and time to first byte, and image p50/p99, better than the TS baseline;
  lower RSS under the media load; e2e green.
- **Gate result (2026-12-11, `bench/results/m1-engine.md`, TS and engine back to back): passed.**
  - Media: `proxy-8mib` 1447 → 3264 MiB/s (+126%), TTFB p50 32.6 → 12.2 ms; `videoplayback-8mib`
    +87%; `proxy-ttfb` 3075 → 7111 req/s, CPU per request −79%.
  - Images: `/vi` 8.2k → 29.6k req/s, p99 3.06 → 0.64 ms; warm transforms 9.9k → 39.8k req/s;
    cold transforms +19% req/s, p99 −14%.
  - Peak RSS 23–30% lower. Pages stay about +0.1 ms p50 (the hop).
  - e2e behind the release engine 36/36. The image (505 MB, against 494 MB) is healthy under Podman,
    drains in order on stop, and exits 0.
- **Review:** two rounds with Gemini 4 Neon (Sol 6.1 hit its usage limit). It approved after fixes
  for HTTP/2 URIs in signed-URL checks, the in-flight gauge on dropped requests, rate-bucket counting
  after a re-lock, and replaced image-cache index entries. Declined nits, all fixed in M2.a:
  - the duplicate client-IP code in `forwarding.rs`;
  - pooled SQLite connections reused after an error;
  - the liveness probe's connection outliving a timeout;
  - binding only the first resolved address;
  - the in-flight gauge set race;
  - a displaced older-format cache file left on disk.

### M2: SQLite and jobs in Rust (tag `v0.1.2-rust.2`)

- **M2.a Database layer.**
  - rusqlite with one writer and a reader pool behind `spawn_blocking`, using the same PRAGMAs.
  - A migrator that reads the drizzle folders and `__drizzle_migrations` without changes, plus the
    foreign-key check. The engine runs migrations before it spawns Bun (feature `migrations`).
  - **Result (2026-12-11):** `engine/src/db/` (one `Database` handle the features share; see its
    module docs and README's "The database"). The migrator matches drizzle-orm 1.0.0-rc.6's byte for
    byte: `tests/sqlite.rs` compares `sqlite_master` and `__drizzle_migrations` against the app's own
    `db/index.ts` run by Bun, fresh and partly migrated in both directions. The engine migrates before
    Bun starts, reports `sousvide_sqlite_bytes`/`_wal_bytes` (Bun stands down), and checkpoints and
    closes last after Bun exits. The image and media routes read through the shared handle. The M1
    review follow-ups are fixed, each with a test.
  - **For M2.b and M3:** read with `db.read`, write with `db.transaction` (`BEGIN IMMEDIATE`). Bun's
    deferred read-then-write transactions can fail with `SQLITE_BUSY` once the engine writes
    concurrently (README, known gaps); give those `{ behavior: 'immediate' }` when a job moves.
    `rusqlite`'s `backup` feature isn't enabled yet (M2.b's backup job needs it).
- **M2.b Jobs.** Port to Rust: `db-maintenance` (optimize, checkpoint, backup via the online backup
  API, verification and rotation), `session-sweep`, `cache-prune` and `feed-events-prune`, with the
  same metrics.
  - **Result for `db-maintenance` and `session-sweep` (2026-12-12):** `engine/src/jobs/` (README,
    "Background jobs"). The runner ports `runner.ts`; Bun's `registerJob` stands down for every
    `jobs:<name>` the engine owns; the bench trigger dispatches by name (`jobs::job`), so
    `cache-prune` and `feed-events-prune` plug in with one arm and one feature each. The backup
    fixes audits 02–06, 21 and 27 (staging file, read-write `integrity_check`,
    `foreign_key_check`, exact-name retention, `0600`/`0700`, failures reach the runner). Maintenance
    bench (`BENCH_PORT_BASE=18800`, 3 runs each, load 2–3): requests overlapping the backup, TS
    3–4 per run at max 592–598 ms (`VACUUM INTO` holds Bun's event loop), engine 106–117 per run at
    p99 14–16 ms and max 14–17 ms, the same as outside the jobs (p99 13–16 ms). `db-maintenance`
    takes 581–587 ms in TS and 592–625 ms in the engine (it also runs the foreign-key check and syncs
    the file). The 700 ms spike that remains is Bun's `cache-prune` (M2.c).
- **M2.c Prune jobs (split from M2.b).** `cache-prune` and `feed-events-prune` in `src/jobs/`, and
  Bun's transactions made `BEGIN IMMEDIATE`.
  - **Result (2026-12-12):** both jobs delete what the app's delete: `tests/prune_jobs.rs` compares every
    table after the app's jobs and the engine's run on copies of one seeded database. On the
    benchmark database the engine's `cache-prune` holds the write lock for at most ~21 ms at a time,
    and leaves it free between transactions. A Bun-like writer waits at most 27 ms while it runs,
    against 795–806 ms behind the app's job, and readers are unaffected
    (`bench/results/m2c-prune-latency.md`). The app's job still stalls requests on Bun's event loop
    for 700–737 ms (`m2c-ts-immediate.json`). All 35 of Bun's transactions start `IMMEDIATE`
    (`transactions.spec.ts`). The engine's runner schedules them (wired at merge).
- **Gate:** no p99 page-latency spike while `cache-prune` and backup run (the TS baseline shows one,
  audit 22); backups restore.
- **Gate result (2026-12-12, `bench/results/m2-engine.md`, TS and engine back to back): passed.**
  - Maintenance (`history-page` while both jobs run): p99 during the jobs 1018 → 15.4 ms (−98.5%),
    max 1018 → 19.9 ms; p99 outside the jobs unchanged (12.9 → 12.4 ms); 187 → 212 req/s; peak RSS
    −30%. `cache-prune` takes longer (735 → 1865 ms) because it gives the write lock back between
    batches; `db-maintenance` 1009 → 1095 ms.
  - Media and images keep M1's gains (`proxy-8mib` +86% MiB/s, `/vi` 3.6× req/s). Pages stay about
    +0.1 ms p50 (the hop).
  - Backups restore: `tests/jobs.rs` opens a published backup with the app's own database module.
  - e2e behind the release engine 36/36 with no `SQLITE_` errors. The image (505 MB) is healthy
    under Podman, migrates on first boot, checkpoints after Bun exits and stops with code 0.
- **Review:** two rounds with Sol 6.1. Round 1 found four, all fixed with tests (8f583d4):
  - the maintenance `wal_checkpoint(TRUNCATE)` held the write lock while it waited for a reader, so
    Bun's writes failed with `SQLITE_BUSY` after 5 s; now `PASSIVE`, then `TRUNCATE` without waiting;
  - `addVideo` and `updateViewerState` checked the video row outside their transaction, so the
    engine's `cache-prune` could delete it in between; the check is now inside;
  - the lease wasn't renewed during a run longer than its TTL; now every 2 minutes, and a run that
    finds it taken counts as failed (no fencing: losing it needs 10 minutes of failed renewals);
  - a cancelled bench trigger detached its run from the gate and `stop`; runs are the runner's tasks.

  Round 2 approved.

- **Open after M2:** missing `videoId` indexes on `playlist_videos` and `feed_recommendations`
  (audit 22); backups are the full file rather than `VACUUM`ed; `sousvide-admin` still migrates on
  its own; without the engine, `backup.ts` keeps the audited bugs.

### M3: data APIs in Rust (tag `v0.1.2-rust.3`)

- **The JSON APIs that read and write SQLite only**, behind `api:<area>` flags: library, playlists,
  history, hidden, subscriptions, ratings, preferences, sessions and tokens, and the matching
  `/api/v1/auth/*` Invidious routes.
- **Imports:** Takeout zip, CSV, OPML, FreeTube, Invidious and NewPipe.
- **Out of scope for now:** routes that need YouTube data. They stay in Bun.
- **Gate:** API p50/p99 and import throughput better than TS; contract tests (arktype → JSON Schema)
  and e2e green.

The YouTube layer (youtubei.js, googlevideo, PO tokens) stays in Bun throughout. See section 5 of the
research.
