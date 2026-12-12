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
- **Out of scope for now:** routes that need YouTube data. They stay in Bun. A ported route whose
  one branch needs YouTube hands that branch to Bun with `Call::forward`.
- **Gate:** API p50/p99 and import throughput better than TS; contract tests (the differential
  harness in `bench/contract/`, with arktype contracts on the Invidious routes) and e2e green.

How an area is built (handlers, registration, limits, invalidation, the differential script, the
bench case) is in README's "API routes". Each area is one agent and one branch.

- **M3.a Foundation and the `api:hidden` pilot.** `engine/src/api/` (dispatch, auth parity, limits,
  invalidation, replies), `bench/contract/` (the differential harness), the `api-areas` bench
  scenario, and the hidden/feedback routes ported.
  - **Result (2026-12-12):** `engine/src/api/` (README, "API routes"). Engine routes answer only when
    the request matches exactly and the engine can settle it as Bun would; everything else (HEAD,
    OPTIONS, trailing slashes, `%`-encoded paths, a refresh-only or legacy cookie, the anonymous
    budget) is forwarded. API identity reads SQLite on every request, so Bun's revocations and
    role changes apply at once. Each limit bucket has one owner, fixed at boot (`SPENDERS`); Bun's
    buckets are spent over the loopback (`POST /api/engine/limits`), and engine writes tell Bun
    which caches to drop (`POST /api/engine/invalidate`, before the response). Handlers can
    `Call::forward` a branch to Bun and `Call::spend` a limit themselves.
  - **Parity:** `bun bench/contract/run.ts --area hidden` (release engine) sends 101 requests per
    profile (private and public): 28×200, 34×204, 8×400, 20×401, 9×403, 2×404. 0 mismatches in
    status, headers, body or any table row. Bun answered 101 `/api` requests in the TS stack and
    11 in the engine stack (the deliberate forwards and the Bun-served
    `GET /api/feed/subscriptions` read of what the engine wrote). `tests/api.rs` covers the
    pipeline against a fake Bun; `areas/hidden.rs` and `api/*` carry the unit tests.
  - **Bench (`bench/results/m3a-engine.md`, 3 runs each, back to back, 8 connections):**
    `hidden-read` (`GET /api/hidden` and `/api/feed/feedback`, 80 rows with signed avatars) p50
    3.30 → 0.55 ms, p99 7.98 → 3.23 ms, 2117 → 12031 req/s; `hidden-write` (`PUT`/`DELETE`
    `/api/hidden/videos/<id>`) p50 0.64 → 0.30 ms, p99 4.32 → 1.87 ms, 9294 → 23419 req/s. Peak
    RSS −16%. CPU per request about even on reads (0.50 → 0.52 ms) and +17% on writes (0.12 →
    0.14 ms, the engine's thread pool plus the idle Bun child).
  - **e2e** behind the release engine (`E2E_ENGINE`): 36/36, no `SQLITE_` errors; the suite's
    `PUT /api/hidden/videos/<id>` goes through the engine.
  - **Open:** a forwarded branch spends the route's declared limit again in Bun; the media routes
    keep their 2 s identity cache (API routes read fresh); an engine write waits for Bun's
    invalidation call (bounded at 2 s, failures logged); the harness depends on the bench seed.
- **M3.b `api:library`:** native playlists, Watch later, Liked and History, and the viewer state
  (`PATCH /api/watch/<id>`). Moves the `progress` bucket's `BUN` spender (the watch `PATCH`) to
  `api:library`.
  - **Result (2026-12-12):** `src/api/areas/library/` ports `GET`/`POST /api/playlists`,
    `GET`/`PATCH`/`DELETE /api/playlists/<id>`, `DELETE /api/playlists/<id>/videos`,
    `PUT`/`PATCH`/`DELETE /api/playlists/<id>/videos/<videoId>` and `PATCH /api/watch/<id>`. Rank
    keys are a port of fractional-indexing, checked against keys the TS library makes
    (`tests/fixtures/playlist-ranks.json`). To Bun (`Call::forward`): `POST` with a `source`, `GET` of
    an id that is no library playlist, and a write that makes Bun fetch the video first (no row, or a
    stub: `PUT`, and a watch patch with a rating, `played` or `watched`). The check runs before the
    `progress` spend and again inside the write's `BEGIN IMMEDIATE` transaction. `progress`'s
    spenders are now `api:library` and `api:invidious-auth` (still Bun's until M3.e); the History
    writes spend it in the handler, and forward when Bun can't answer. A like change writes
    `builtAt = 0` in the transaction and sends `recommendation-pool`. Preferences are read from
    `users` per request.
  - **Parity:** `bun bench/contract/run.ts --area library` (release engine): 363 requests per
    profile (168–169×200, 23×201, 13×204, 63×400, 39–40×401, 27×403, 16×404, 4×409, 3×413, 3×429,
    1×500 and 2×502 from Bun's YouTube branches), 0 mismatches in status, headers, body or any
    table row (triggers included), in both profiles and three runs; Bun answered 14 (private) and
    46 (public, the anonymous budget) of the engine stack's requests. With `api:hidden` too: 464
    requests, 0 mismatches. POST's random ids are `volatile` (a foundation change to the harness).
  - **Bench (`bench/results/m3b-engine.md`, 3 runs each, back to back, load 2.7):**
    `library-read` (a 2,000-video playlist, page 1 and a cursor page, plus the list) p50 14.6 →
    2.46 ms, p99 34.3 → 12.1 ms, 473 → 2462 req/s; `library-write` (`PUT`/`DELETE` Watch later)
    p50 1.21 → 0.40 ms, p99 6.10 → 2.13 ms, 5034 → 17734 req/s; `library-progress` (the heartbeat
    over 9,999 users) p50 1.24 → 0.82 ms, p99 4.48 → 2.35 ms, 5335 → 9659 req/s. Peak RSS −18 to
    −28%. CPU per request +15% on the read and +33% on the heartbeat (its loopback limit spend).
  - **e2e** behind the release engine: 36/36, no `SQLITE_` errors; the library and menus specs'
    playlist writes go through the engine.
  - **Deviations:** for a known video the engine writes without Bun's best-effort `getVideoInfo`
    refresh (a no-op while the details are under six hours old; otherwise Bun would refresh the
    metadata or mark the video unavailable first). The answer is the one Bun gives whenever YouTube
    fails.
  - **Open:** a forward after a prune race spends `progress` twice; once M3.e makes `progress` the
    engine's, a request forwarded for a stub spends Bun's copy of the bucket; the README tables
    re-pad when a row widens them, so parallel areas conflict on those lines.
- **M3.c `api:subscriptions`:** subscriptions and the feed click. `PUT` starts Bun's channel refresh
  (`refreshChannelNow`, YouTube): add an event kind Bun acts on (`refresh-channel`).
  - **Result (2026-12-12):** `src/api/areas/subscriptions/` answers `GET /api/subscriptions`,
    `DELETE /api/subscriptions/<channelId>` and `POST /api/feed/click`. **`PUT` stays Bun's**, and
    footnote 4 understates why: before it writes anything, `subscribeToChannel` asks
    `getChannelInfo` for the channel's name, handle and avatar (a YouTube fetch, or Bun's in-memory
    `channel:info:<id>` entry, which the engine can't see) and answers with them, for a known channel
    too. So the engine settles CSRF, identity and the id (400 `INVALID_CHANNEL_ID`) and forwards
    every valid `PUT`; Bun's route starts `refreshChannelNow` itself, so no `refresh-channel` kind
    was added (nothing would send it; `POST /api/v1/auth/subscriptions/<ucid>` has the same
    `getChannelInfo` call). No invalidation: Bun's handlers drop nothing after these writes, and its
    feed pools key themselves by the subscription list they read per request. No limit bucket. The
    list sorts as Bun's `localeCompare` (ICU, `en-US` whatever `LANG` says, which collates as the
    root locale) with `icu_collator` sort keys; the click body is read by a `JSON.parse`-exact
    reader (`serde_json` refuses infinities, lone surrogates and 128-deep nesting that fit in the
    256-byte cap) with arktype's messages, including `received Infinity`.
  - **Parity:** `bun bench/contract/run.ts --area subscriptions` (release engine) sends 110 requests
    per profile: 19×200, 28×204, 25×400, 18×401, 9×403, 3×404, 2×413, 6×500 (the valid `PUT`s: Bun
    can't reach YouTube in the harness). 0 mismatches in status, headers, body or any table row, in
    both profiles; Bun answered 110 `/api` requests in the TS stack and 20 in the engine stack (the
    `PUT`s, the Bun-served `GET /api/feed/subscriptions` reads after each engine write, and the
    shapes the engine forwards by design). With `api:hidden` in the same run: 211 per profile, 0
    mismatches. `areas/subscriptions/tests.rs` covers the SQL, the collation against Bun's answers,
    and the body reader.
  - **Bench (`bench/results/m3c-engine.md`, 3 runs each, back to back, 8 connections; load 4.3–5.0
    for TS, 2.9–4.2 for the engine):** `subscriptions-read` (300 channels, signed avatars) p50 39.7
    → 3.90 ms, p99 89.8 → 8.56 ms, 171 → 1838 req/s, CPU 5.92 → 3.51 ms/req;
    `subscriptions-write` (`DELETE` across 500 users × 300 rows, re-subscribed in SQL between runs)
    p50 0.81 → 0.44 ms, p99 21.7 → 18.4 ms, 5341 → 8976 req/s, CPU 0.17 → 0.19 ms/req (+12%, as
    `hidden-write`); `feed-click` (16 384 shown videos) p50 1.05 → 0.53 ms, p99 14.0 → 12.0 ms,
    4710 → 8701 req/s, CPU 0.19 → 0.18 ms/req. Peak RSS −28%. Both write p99s are SQLite's WAL
    checkpoints inside the run, in either process.
  - **e2e** behind the release engine (`E2E_ENGINE`): 36/36, no `SQLITE_` errors. The suite seeds
    subscriptions in SQL and reads pages; it calls none of these routes, so the contract script is
    their coverage.
  - **Open:** half of `subscriptions-read`'s CPU is signing 300 avatars (1.7 ms in
    `MediaUrls::aux_url`, which parses the origin and rebuilds the query per URL); Bun answers a
    `PUT` with 500 `INTERNAL_ERROR` when YouTube is down (kept); `bench/lib/load.ts` gained a request
    `body`.
- **M3.d `api:account`:** account, password, preferences, avatar, API tokens, registration, refresh
  and sessions, `/api/instance`. Its handlers call `checkLimits` themselves (`register`,
  `invitation`, `refresh`, sign-in): add those buckets to `SPENDERS`, with `BUN` where the pages
  spend them too (the sign-in form). Most writes here need invalidations (`user`, `session-revoked`,
  `api-token`, `api-tokens-of-user`, `basic-auth-of-user`, `pairings-of-user`).
  - **Result (2026-12-12):** the sixteen routes of `account/`, `auth/{register,refresh,sessions}`
    and `instance.ts` in `src/api/areas/account/` (README, "`api:account`"). argon2id with Bun's
    PHC parameters both ways (Bun verifies engine hashes, the engine Bun's), the same bounded
    password queue, refresh rotation with successor tokens and reuse detection, and Bun's sign-in
    backoff kept in Bun through `POST /api/engine/signin-attempt` (new). `register`, `invitation`
    and the sign-in buckets are Bun's; `refresh` is the engine's. Forwarded before any side effect:
    unparsable or arktype-invalid bodies, non-ASCII text, bcrypt hashes, Gravatar imports
    (registration with an email, JSON or `?source=gravatar` avatars), AVIF uploads.
  - **Parity:** `bun bench/contract/run.ts` (hidden and account, release engine): 247 requests per
    profile, 0 mismatches in status, headers, body or rows; the account script alone sends 146
    (Bun answered 39 of its `/api` requests in the engine stack: forwards and the Bun-served
    proofs). Bun refuses a session the engine revoked (deleted, reused after the grace period,
    signed out by a password change), a deleted account and a revoked API token at once, and reads
    a preference the engine wrote. The normaliser keeps the argon2id format and the 30/90/365-day
    expiries.
  - **Bench (`bench/results/m3d-engine.md`, 3 runs each, back to back, load average 6–9 from the
    other agents):** `account-read` (`GET /api/account` and `/api/instance`) p50 0.77 → 0.26 ms,
    p99 2.50 → 0.70 ms, 8833 → 27192 req/s; `account-write` (preferences `PATCH`) p50 1.78 → 0.93
    ms, p99 17.3 → 3.26 ms, 2644 → 7479 req/s, CPU per request +13% (Bun's invalidation call);
    `account-refresh` p50 0.68 → 0.16 ms, p99 3.08 → 0.40 ms, 9196 → 46381 req/s, nearly all the
    per-address limit's 429 in both stacks, client-bound on the engine side.
  - **e2e** behind the release engine: 36/36, no `SQLITE_` errors.
  - **Deviations:** a locked sign-in pair still costs an argon2 run (the engine checks before it
    asks the backoff); the password queue is per process (twice the peak with both answering);
    avatar bytes and etags differ from sharp's; the common-password list is a tested copy.
  - **Open:** a malformed refresh body is forwarded and spends Bun's copy of the refresh bucket;
    invite-only registration (`SOUSVIDE_REGISTRATION=invite`) is checked by unit tests (code
    parsing, Bun's code hash), not by the contract, whose stacks run with open registration.
- **M3.e `api:invidious-auth`:** `/api/v1/auth/*`. Reuses M3.b's and M3.c's SQL, so it starts after
  they merge. Every answer checked with the route's arktype contract (`contract(schema)` steps).
  - **Result (2026-12-12):** `src/api/areas/invidious_auth/` has a route for each of the
    seventeen exports of `pages/api/v1/auth/**` and answers sixteen when
    `SOUSVIDE_ENABLE_INVIDIOUS_API=on`: the feed, History (`GET`/`DELETE`, `POST`/`DELETE <id>`),
    notifications (`GET`, the open 404, and `POST`),
    playlists (`GET`/`POST`, `GET`/`PATCH`/`DELETE <plid>`, `POST <plid>/videos`,
    `DELETE <plid>/videos/<indexId>`), `GET subscriptions` and `DELETE subscriptions/<ucid>`.
    Bun's envelope is ported as is (the user check, `scopeIncludesScope` on `METHOD:path`, upstream's
    `{ error }`, CORS on every answer, `no-store`). The library and subscription commands are
    `api:library`'s and `api:subscriptions`'s, shared within the crate in a separate
    `refactor(engine/api)` commit (no behaviour change; their scripts rerun at 0 mismatches). To
    Bun: `POST subscriptions/<ucid>` (YouTube, after the engine's 403s and 400), adding a video
    with no row or a stub (checked again inside the `BEGIN IMMEDIATE` transaction), Basic
    credentials, `OPTIONS` and `HEAD`. `progress` is now the engine's (both spenders served):
    `POST history/<id>` spends it after the scope check, as the TS route does. A Liked write
    resets the recommendation pool and sends `recommendation-pool`. Not ported: `GET /api/v1/stats`
    (a constant) and `GET /api/v1/popular` (Bun's 15-minute `cached()` of the AiSList and YouTube).
  - **Parity:** `bun bench/contract/run.ts --area invidious-auth` (release engine, Invidious API on):
    241 requests per profile (54×200, 13×201, 87×204, 31×400, 22–23×403, 18–19×404, 3×409,
    3×413, 5×429, 2×500, 2×502), 0 mismatches in status, headers, body or rows, every JSON answer
    passing the app's arktype contract (errors: exactly `{"error":"…"}`); Bun answered 16 of its
    `/api` requests in the engine stack (the forwards and the Bun-served reads of what the engine
    wrote). All five areas together: 961 requests per profile, 0 mismatches.
  - **Bench (`bench/results/m3e-engine.md`, the `api-areas` scenario, 3 runs each, back to back,
    load average 2.6–3.7):** `invidious-read` (`GET` playlists, history, feed and a 100-entry page
    of a 2,000-video playlist) p50 20.5 → 5.31 ms, p99 57.7 → 14.5 ms, 320 → 1868 req/s, CPU per
    request +16% (probably the nine signed thumbnail URLs per video, like M3.c's avatars; not
    profiled); `invidious-write` (`POST history/<id>` across 9,999 users) p50 1.73 → 0.50 ms,
    p99 6.71 → 2.72 ms, 3725 → 13388 req/s, CPU per request −14%. Peak RSS −31%. With `progress`
    the engine's, `library-progress` no longer spends over the loopback: 5427 → 20232 req/s, CPU per
    request now even with Bun (it was +33% in M3.b).
  - **e2e** behind the release engine: 36/36, no `SQLITE_` errors (the suite runs without the
    Invidious API, so this checks that nothing else changed).
  - **Deviations:** as in `api:library`, a known video is added without Bun's best-effort
    `getVideoInfo` refresh; a watch handed to Bun has spent the engine's `progress` and spends
    Bun's copy too (which never refuses earlier, as it only sees those); a stored scope without `:`
    is the same 500 but logs `[invidious] a token scope without a path` instead of Bun's stack.
  - **Resolved at the merge:** `bench/lib/api-areas.ts` was over oxlint's 300-line `max-lines` (a
    warning that made `bun run check` exit 1); each area's cases now live in
    `bench/lib/areas/<area>.ts`, and Bun's limit routes moved from `engine-calls.ts` to
    `engine-limits.ts`.
- **M3.f `api:imports`:** the import uploads, preview and status. Parsing Takeout zips, CSV, OPML,
  FreeTube, Invidious and NewPipe exports; the post-import feed warm-up reaches YouTube, so it needs
  a Bun event kind (`warm-feeds`). Gate: import throughput.
  - **Result (2026-12-12):** `src/api/areas/imports/` serves every import route: the six kinds,
    the preview and the status (`POST /api/imports/status`, which Bun has no handler for, is
    forwarded). Every parser is ported (Takeout ZIP, its CSVs and streamed watch history,
    Invidious, NewPipe JSON and database ZIP, FreeTube, OPML), with `Date.parse` (V8's parser, as
    Bun runs it, plus the local zone), `JSON.parse`, the XML validator/parser, `formData()` and
    the ZIP reader behaving as the JS ones do, guards included. The job is the engine's: the gate
    (one upload per user, 409; two at once, 503 with `Retry-After: 30`), the preview's "a newer
    file replaces this one", 200-row `BEGIN IMMEDIATE` transactions. `DELETE /api/imports/status`
    stops a running save between two transactions (Bun's only stopped the warm-up) and sends
    `cancel-warming`. The warm-up stays in Bun: the engine posts `warm-feeds`, Bun answers with
    the warm-up's NDJSON, and the engine relays it after its `result` line (`Reply::stream`, a
    foundation commit) and mirrors the progress for `GET /api/imports/status`.
  - **Parity:** `bench/imports/differential.ts` runs Bun's parsers and the engine's on 679 inputs
    (the TS specs' shapes, broken and odd inputs, 600 seeded mutations, a 20,000-watch Takeout,
    bombs and caps) in 3 time zones, plus 1,850 playlist-rank cases: 0 mismatches. `bun
    bench/contract/run.ts` (hidden + imports, release engine): 191 requests per profile, 0
    mismatches in status, headers, bodies (the NDJSON warm-up included) or any table row; the
    imports script is 90 of them (28×200, 2×204, 33×400, 8×401, 5×403, 7×404, 3×413, 3×422,
    1×500). Found on the way: Bun's `maxNestedTags` (100) in fast-xml-parser, now ported.
  - **Bench (`bench/results/m3f-engine.md`, 3 runs each, back to back, load 4–5.3):**
    `imports-status` p50 0.62 → 0.24 ms, p99 2.27 → 0.83 ms, 9887 → 30867 req/s. The Takeout
    import (21,600 history and playlist rows) 2211 → 839 ms (9.8k → 25.7k rows/s), its preview
    258 → 63 ms; reads p99 during the import 92.7 → 30.0 ms. OPML 67.5 → 39.8 ms. The 300-channel
    CSV is even (54.9 → 58.4 ms, ranges overlap): one loopback round trip to start Bun's warm-up
    before the `result` line. Longest write-lock hold in the Takeout import: 13–31.5 ms over 104
    transactions.
  - **e2e** behind the release engine: 36/36 (the four `import.spec.ts` cases through the engine),
    no `SQLITE_` errors.
  - **Deviations:** the cancel stops the save, not only the warm-up; a warm-up Bun resumed after a
    restart shows `STARTING` progress through the engine (it isn't relayed); a lone surrogate in a
    title is U+FFFD from the start (Bun's SQLite write makes it the same); zlib checks a stored
    block's length complement, fflate doesn't (a damaged stored entry fails a step earlier).
  - **Open:** the warm-up hand-off costs a loopback round trip; the gates and the preview
    supersede are per engine process, as Bun's were per process.
- **M3 review** (three rounds. Round 1: Sol 6.1 on the foundation, account and imports, Gemini 4
  Neon on the data areas after Sol's run on them was refused by its provider; each fix set is a
  sub-bullet).
  - **Security findings S1–S4 (2026-12-12), each with a test that failed before:** (S1)
    invalidations go to Bun in bodies of at most 32 KiB (800 revoked sessions were one 72 KB body
    that Bun refused with a 413, applying none), and what Bun didn't take is retried in the
    background for ten minutes, an access token's lifetime (`src/api/delivery.rs`). A body Bun
    refuses with a 4xx is resent one event at a time; `warm-feeds` and `cancel-warming` are never
    resent; `sousvide_engine_invalidations_undelivered_total{outcome}` counts the misses. Bun's
    revoked set keeps the later window, so a resent event is harmless. (S2) Each API request runs
    in a task of its own, so a client that leaves can't cut a handler between its commit and its
    invalidations. A password change writes the hash and revokes the other sessions and the API
    tokens in one transaction, and so does an account deletion with its sessions. (S3) A password
    waiter that is dropped gives its queue place back. (S4) `refresh` is Bun's bucket: a client can
    take `POST /api/auth/refresh` to Bun's route unspent (the legacy cookie, a `%`-encoded path), so
    an engine copy doubled the budget. `Call::owns_limit` is new, for handlers that forward after
    spending. Full contract run: 1051 requests per profile, 0 mismatches; e2e 36/36.
  - Engine refreshes now pay a loopback round trip: M3.d's `account-refresh` numbers no longer
    hold (see the gate result).
  - **`api:library` and `api:invidious-auth`:** (S1) `addToPlaylist` and `recordWatch` counted a
    row error from `INSERT … RETURNING` as a row (`query_map(…).count()`), so a trigger or
    constraint failure answered success and committed half a rating or watch; it now propagates
    and rolls back. (S2) `progress` is spent once per History write, where Bun spends it (before
    its fetch): an engine-owned bucket before a stub or unknown video is handed to Bun (it was
    after, so a user out of tokens got Bun's fresh copy), a Bun-owned one left to Bun's route (the
    Invidious watch spent it over the loopback and Bun spent it again). Bun's copy still counts the
    engine-spent forwards; it can't stand down, as it can't tell them from requests forwarded
    before any limit (Basic credentials, a refresh cookie), and it adds no budget.
    `Call::engine_owns` (foundation) and `bun bench/contract/run.ts --without <feature>` (harness
    foundation) came with it. (S3) Body keys are checked in the schema's declaration order, which is
    arktype 3.0.5's (run on the app's schemas; its `json` lists optional keys sorted, hence the old
    alphabetical order). (S4) `add_video` and `patch_viewer` read the preferences inside their
    `BEGIN IMMEDIATE` transaction. Contract: 28 new steps (multi-invalid bodies, limited stub and
    unknown-video writes on both route families, an admin burst of stub watches that is refused
    from the 31st when spent twice). The pre-fix binary fails 23 of them with every area on, and
    30 requests of the burst `--without api:library`. The fixed one: every area, 1078 requests per
    profile, 0 mismatches; `--area invidious-auth --without api:library` (251) and `--area library
    --without api:invidious-auth` (380), 0 mismatches in both profiles. e2e behind the release
    engine: 36/36 (the non-`@youtube` suite).
  - **`api:imports`, S1–S5, all fixed, each with a test:**
    - S1: `JSON.parse` indexes an object past 16 members, which makes it linear (200,000 keys:
      27.5 s → 43 ms in release), and a large export stops parsing once the client leaves.
    - S2: an uploaded `NewPipe` database is read with bounds (`upload_db.rs`). It is opened
      `immutable`, `query_only` and untrusted. Its five tables must be real tables, with no views,
      virtual tables or generated columns. SQLite stops after 5·10⁸ instructions or on a cancel,
      and the read caps rows, text and value size. A 20 KB recursive view made 100,000 rows
      before; it is now Bun's "invalid database" error.
    - S3: the CSV reader never stores a cell past the header's width. 5 MB of commas: +122 MB
      peak RSS → +0.1 MB, with records still read as the TS does (every input up to 6 characters
      of an 8-symbol alphabet is checked against the TS's algorithm). Multipart imports now wait
      for one of four turns.
    - S4: a local time in a DST gap takes its instant from the resolved time (New York's
      02:30 on 2026-03-08 was an hour early). The differential gains gap and overlap dates, and
      runs in `Europe/Berlin` and `Australia/Lord_Howe` too.
    - S5: a cancelled save reports accurate partial counts, with `"cancelled": true` and
      `unsaved`. It still re-ranks the history and sends no `warm-feeds`.
    - **Also found:** the engine read a WAL-header `NewPipe` database that Bun's read-only open
      refuses (a differential mismatch the corpus didn't have). It now refuses it as Bun does.
    - **Deviations from Bun** (README, "`api:imports`"): the `NewPipe` bounds, the CSV's early
      column error, the multipart turns and the cancelled result.
    - **Checked:** the parser differential has 483 inputs × 5 zones and 0 mismatches. The full
      contract harness has 1,051 requests per profile and 0 mismatches. Imports throughput is even
      (`bench/results/m3-review-imports-engine.md`): Takeout 795 → 782 ms, CSV 47 → 41 ms, preview
      61 → 65 ms and OPML 37 → 44 ms, all with overlapping ranges. e2e behind the release engine
      passes 36/36.
  - **Round 2** (Sol 6.1 on every slice; it ran on the data areas this time): 12 of 13 round-1
    findings resolved. Still open: `progress` could still be spent in two buckets, because the
    engine forwards at the identity step (`Cookie: session=x` next to valid credentials) before
    any limit. New: a late or repeated `pairings-of-user` dropped TV approvals made after the
    password change; FreeTube's line-delimited exports never checked the cancel (each line resets
    the parser's count); NewPipe playlist rows sharing a `uid` each took all its streams (200 rows,
    10,000 videos), past every query limit. Fixed: `progress` lists `BUN` like `refresh`, so no
    bucket is the engine's now and `Call::owns_limit`/`engine_owns` went (f41d8f0, with a contract
    step that fails on the old engine); the event carries `revokedAt` and Bun drops only approvals
    decided by then (862fc2a); the lines check the cancel, and the playlists' videos count against
    the row limit (52a2bd3).
  - **Round 3** approved the three fixes with no new findings.
- **Gate result (2026-12-12, `bench/results/m3-engine.md` at the gate, `m3-review-engine.md` after
  the review fixes, each against `m3-ts.json`): passed.**
  - Every API case but one beats the TS stack on p50, p99 and req/s, after the review:
    `subscriptions-read` p50 37.0 → 3.43 ms (11×), `library-read` 14.4 → 2.40 ms, `invidious-read`
    22.0 → 5.40 ms, `hidden-read` 3.30 → 0.56 ms; writes −20 to −67% p50 (`library-progress`, now
    spent in Bun, −35%). Peak RSS about −40%.
  - **The exception is `account-refresh`**: 12771 → 10232 req/s, p50 0.53 → 0.64 ms. The case is
    the limited path (6 refreshes and 61,000 429s a run), and the review made `refresh` Bun's
    bucket (a client can reach Bun's route unspent), so each one pays the loopback spend on top of
    the engine's work; at the gate, before that fix, it was 51759 req/s. Kept: one budget is the
    point, and a client refreshes once per access token (ten minutes).
  - Imports: Takeout 2211 → about 795 ms; the `imports` mix p99 −52% (p90 was +17% at the gate,
    from the Bun-served history page in the mix; −27% p50 after). Maintenance p99 during the jobs
    6336 → 13.2 ms. Media and images keep M1's gains; pages stay about +0.1 ms p50.
  - Contract harness: 1079 requests per profile with every area, 0 mismatches; e2e behind the
    release engine 36/36. The image (`sousvide:0.1.2-rust.3`, 509 MB) is healthy under Podman,
    answers `/api/instance` from Rust and drains in order on stop.
- **Open after M3:** the JSON reader deviation (`Call::json_body` used `serde_json`; fixed in M4.c); `refresh` and `progress` cost a loopback per
  request; audit 22's missing `videoId` indexes; `sousvide-admin` still migrates on its own.

**Parallel split.** Wave 1 runs four agents at once: M3.b, M3.c, M3.d and M3.f. They share no
route, no SQL module and no bucket row except `progress` (M3.b only). Wave 2 is M3.e, alone, after
M3.b and M3.c merge.

**Files.** An area owns `engine/src/api/areas/<area>.rs` (or `areas/<area>/`), its tests, and
`bench/contract/scripts/<area>.ts`. It may only **append** (one entry or row each, no reordering) to:

- `engine/src/config.rs` (`ENGINE_FEATURES`), `engine/src/api/areas/mod.rs` (`AREAS`, `mod`);
- `engine/src/api/limits.rs` (`SPENDERS` rows; M3.b also edits the `progress` row);
- `engine/src/api/invalidate.rs` and `packages/app/src/server/engine-calls.ts` (a new event kind,
  with its Bun side and a spec case);
- `bench/lib/api-areas.ts` (cases; since the M3 merge each area's go in `bench/lib/areas/<area>.ts`),
  `bench/contract/scripts/index.ts` (`SCRIPTS`);
- README's feature table and the "API routes" tables, and this section (its own result).

It must not edit the rest of `engine/src/api/` (`mod`, `call`, `reply`, `error`, `json`, `gate`,
`finish`, `identity`, `params`, `router`, `urls`), `engine/src/auth/`, `bench/contract/run.ts` or
`bench/contract/lib/`. A foundation change an area needs goes in its own commit, says why, and
reruns every area's contract script; the coordinator merges those first.

**Route inventory** (`packages/app/src/pages/api/`, route files only). YouTube: **Y** the route
reaches YouTube (or another outside service), **part** one branch does, **–** SQLite and memory
only.

| File                                                                                                                                                                                     | Methods          | YouTube | Area                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------- | ------------------------ |
| `hidden/index.ts`                                                                                                                                                                        | GET              | –       | `api:hidden` (M3.a)      |
| `hidden/videos/index.ts`                                                                                                                                                                 | DELETE           | –       | `api:hidden` (M3.a)      |
| `hidden/videos/[id].ts`                                                                                                                                                                  | PUT DELETE       | –       | `api:hidden` (M3.a)      |
| `hidden/channels/[id].ts`                                                                                                                                                                | PUT DELETE       | –       | `api:hidden` (M3.a)      |
| `feed/feedback/index.ts`                                                                                                                                                                 | GET              | –       | `api:hidden` (M3.a)      |
| `feed/feedback/videos/[id].ts`                                                                                                                                                           | PUT DELETE       | –       | `api:hidden` (M3.a)      |
| `feed/feedback/channels/[id].ts`                                                                                                                                                         | PUT DELETE       | –       | `api:hidden` (M3.a)      |
| `playlists/index.ts`                                                                                                                                                                     | GET POST         | part¹   | `api:library`            |
| `playlists/[playlistId]/index.ts`                                                                                                                                                        | GET PATCH DELETE | part²   | `api:library`            |
| `playlists/[playlistId]/videos/index.ts`                                                                                                                                                 | DELETE           | –       | `api:library`            |
| `playlists/[playlistId]/videos/[videoId].ts`                                                                                                                                             | PUT PATCH DELETE | part³   | `api:library`            |
| `watch/[id].ts`                                                                                                                                                                          | PATCH            | –       | `api:library`            |
| `watch/[id].ts`                                                                                                                                                                          | GET              | Y       | Bun                      |
| `subscriptions/index.ts`                                                                                                                                                                 | GET              | –       | `api:subscriptions`      |
| `subscriptions/[channelId].ts`                                                                                                                                                           | PUT DELETE       | part⁴   | `api:subscriptions`      |
| `feed/click.ts`                                                                                                                                                                          | POST             | –       | `api:subscriptions`      |
| `account/index.ts`                                                                                                                                                                       | GET PATCH DELETE | –       | `api:account`            |
| `account/password.ts`                                                                                                                                                                    | PUT              | –       | `api:account`            |
| `account/preferences.ts`                                                                                                                                                                 | PATCH            | –       | `api:account`            |
| `account/avatar.ts`                                                                                                                                                                      | GET PUT DELETE   | part⁵   | `api:account`            |
| `account/tokens/index.ts`                                                                                                                                                                | GET              | –       | `api:account`            |
| `account/tokens/[id].ts`                                                                                                                                                                 | DELETE           | –       | `api:account`            |
| `auth/register.ts`                                                                                                                                                                       | POST             | –       | `api:account`            |
| `auth/refresh.ts`                                                                                                                                                                        | POST             | –       | `api:account`            |
| `auth/sessions/index.ts`                                                                                                                                                                 | GET POST         | –       | `api:account`            |
| `auth/sessions/[id].ts`                                                                                                                                                                  | DELETE           | –       | `api:account`            |
| `instance.ts`                                                                                                                                                                            | GET              | –       | `api:account`            |
| `v1/auth/feed.ts`                                                                                                                                                                        | GET              | –       | `api:invidious-auth`     |
| `v1/auth/history/index.ts`                                                                                                                                                               | GET DELETE       | –       | `api:invidious-auth`     |
| `v1/auth/history/[id].ts`                                                                                                                                                                | POST DELETE      | part³   | `api:invidious-auth`     |
| `v1/auth/notifications.ts`                                                                                                                                                               | GET POST         | –       | `api:invidious-auth`     |
| `v1/auth/playlists/index.ts`                                                                                                                                                             | GET POST         | –       | `api:invidious-auth`     |
| `v1/auth/playlists/[plid]/index.ts`                                                                                                                                                      | GET PATCH DELETE | –       | `api:invidious-auth`     |
| `v1/auth/playlists/[plid]/videos/index.ts`                                                                                                                                               | POST             | part³   | `api:invidious-auth`     |
| `v1/auth/playlists/[plid]/videos/[indexId].ts`                                                                                                                                           | DELETE           | –       | `api:invidious-auth`     |
| `v1/auth/subscriptions/index.ts`                                                                                                                                                         | GET              | –       | `api:invidious-auth`     |
| `v1/auth/subscriptions/[ucid].ts`                                                                                                                                                        | POST DELETE      | part⁴   | `api:invidious-auth`     |
| `v1/stats.ts`, `v1/popular.ts`                                                                                                                                                           | GET              | –       | `api:invidious-auth`⁶    |
| `imports/[kind].ts`                                                                                                                                                                      | POST             | part⁷   | `api:imports`            |
| `imports/preview.ts`                                                                                                                                                                     | POST             | part⁷   | `api:imports`            |
| `imports/status.ts`                                                                                                                                                                      | GET DELETE       | part⁷   | `api:imports`            |
| `auth/pairings/index.ts`, `token.ts`                                                                                                                                                     | POST             | –       | Bun⁸                     |
| `auth/pairings/[code].ts`                                                                                                                                                                | GET PATCH        | –       | Bun⁸                     |
| `feed/index.ts`, `feed/live.ts`                                                                                                                                                          | GET              | Y       | Bun                      |
| `feed/live-count.ts`                                                                                                                                                                     | GET              | Y       | Bun                      |
| `feed/subscriptions.ts`                                                                                                                                                                  | GET              | Y       | Bun⁹                     |
| `search.ts`, `search/suggestions.ts`                                                                                                                                                     | GET              | Y       | Bun                      |
| `channels/[id].ts`, `[tab].ts`, `search.ts`                                                                                                                                              | GET              | Y       | Bun                      |
| `watch/[id]/comments.ts`, `transcript.ts`                                                                                                                                                | GET              | Y       | Bun                      |
| `manifest/dash/id/[id].ts` (and `[exp]/[sig]`), `manifest/hls_variant/[...rest].ts`                                                                                                      | GET HEAD OPTIONS | Y       | Bun                      |
| `v1/videos`, `v1/captions`, `v1/storyboards` `/[id].ts`                                                                                                                                  | GET HEAD OPTIONS | Y       | Bun                      |
| `v1/channels/**`, `v1/comments/[id].ts`, `v1/post/**`, `v1/hashtag/[tag].ts`, `v1/playlists/[plid].ts`, `v1/resolveurl.ts`, `v1/search.ts`, `v1/search/suggestions.ts`, `v1/trending.ts` | GET (OPTIONS)    | Y       | Bun                      |
| `v1/[...path].ts`                                                                                                                                                                        | ALL OPTIONS      | –       | Bun (Invidious 404)      |
| `engine/invalidate.ts`, `engine/limits.ts`, `engine/po-token-ignored.ts`                                                                                                                 | POST             | –       | Bun (the engine's calls) |
| `bench/jobs/[name].ts`                                                                                                                                                                   | POST             | –       | Bun (bench only)         |

1. `POST` with `source` copies a YouTube playlist: forward that branch.
2. A YouTube playlist id (not a native one) is fetched: forward.
3. Adding a video the database doesn't have yet fetches it (`addVideo` → `getVideoInfo`): forward
   when the row is missing. The History playlist spends `progress` inside the handler
   (`call.spend`).
4. Subscribing calls `getChannelInfo` first (YouTube, or Bun's in-memory channel cache) even for a
   channel the database knows, so `PUT /api/subscriptions/<id>` is forwarded whole after the
   engine's CSRF, identity and id checks (M3.c); Bun's route then starts `refreshChannelNow` itself.
   The Invidious `POST /api/v1/auth/subscriptions/<ucid>` has the same call: forward it too (M3.e).
5. `PUT ?source=gravatar` (and a JSON `email` body) fetches Gravatar under the `gravatarImport`
   limit: forward, or port the fetch.
6. Optional: aggregate reads (counts, the popular list from the cache table); port if cheap.
7. Parsing and the import job are SQLite only; warming feeds afterwards reaches YouTube (a Bun event).
8. The pairing store lives in Bun's memory.
9. Reads the subscription pool Bun keeps in memory and refreshes from YouTube.

The YouTube layer (youtubei.js, googlevideo, PO tokens) stays in Bun throughout. See section 5 of
the research.

### M4: open items and main's changes (tag `v0.1.2-rust.4`)

- **M4.c API parity** (`ak/m4-api-parity`).
  - **Result (2026-12-12):** the JSON reader deviation is gone. Every engine route reads its body
    with one `JSON.parse` reader (`src/api/body.rs`, the library's, behind `Call::json_body`):
    `1e400` is `Infinity`, nesting of any depth parses without recursion, and a lone surrogate is
    U+FFFD (what bun:sqlite stores). Where Bun would answer with that string or write it into JSON
    text, `JSON.stringify` writes the escape back, so such a body goes to Bun: the account routes
    and the Invidious add-video error that echoes the id (the one mismatch on the M3 tip). The
    click beacon's own parser is gone; account bodies with `Infinity` or deep nesting are now the
    engine's. Contract steps send all three to every JSON-body route (`scripts/odd-json.ts`); with
    the reader gated on `serde_json` again the private profile has 116 mismatches.
  - `GET /api/subscriptions` signs its 300 avatars through `urls::Avatars` (the origin parsed and
    the HMAC keyed once, plain paths written out directly; unit tests compare it with the general
    path): CPU 3.33 → 2.05 ms/req, 2143 → 2664 req/s against `m3-review-engine`
    (`bench/results/m4c-engine.md`). The machine was loaded (load average 8–10), so the other cases
    moved ±30% with code they share unchanged; `m4c-control-m3-engine` is the M3 binary under the
    same load (subscriptions-read 3.86 ms/req there).
  - Invite-only registration has a contract profile, `invite` (private, `SOUSVIDE_REGISTRATION=
    invite`, the loopback trusted as a proxy so steps pick their address): valid, invalid, used and
    expired tokens and codes, and the `register`, `invitation`, `invitation48` and short-code
    buckets. Contract harness: private 1149, public 1149, invite 162 requests, 0 mismatches.

- **M4.a database and backups.**
  - **Result (2026-12-12):**
    - **`videoId` indexes (audit 22).** Migration `20261212163650_video_id_indexes` (drizzle-kit,
      snapshot consistent) adds `playlist_videos_video_id`, `feed_recommendations_video_id` and
      `video_ratings_video_id` (its foreign key from `videos` had the same full scan per deleted
      video). Bun's migrator and the engine's apply it (`tests/sqlite.rs` parity). EXPLAIN QUERY
      PLAN: the app's `videoPrunable` playlist check `SEARCH … USING PRIMARY KEY (ANY(playlistId) AND
      videoId=?)` → `SEARCH … USING COVERING INDEX playlist_videos_video_id (videoId=?)`; its "on any
      playlist" chunk `SCAN … playlist_videos_rank` → that index; a recommendation by video `SCAN` →
      `SEARCH`; `DELETE FROM videos` checks and cascades through the new indexes. Deleting 497
      videos (benchmark database plus 200 recommendations per user) 12.6–13.7 s → 1.9–2.4 ms. The
      engine's `PRUNABLE_VIDEOS` probes the two indexes per video, and its table warm-up is gone. Bench
      (`bench/results/m4a-*.md`, 3 runs, back to back, load 7–9 from other work): `cache-prune`
      1335–2472 → 94–129 ms in the engine, 736–1032 → 17–74 ms in the app, where the request
      overlapping it waited 728–747 ms and now 16–56 ms. Writes: 100 playlist rows 0.26 → 0.41–0.44
      ms, a 200-row recommendation pool 0.61–0.68 → 1.14–1.39 ms.
    - **Compacted backups.** The online-backup copy goes to a private `.….db.copy.partial`, is
      `VACUUM INTO` the `0600` staging file on the same blocking thread (nothing of the live database
      is read or locked; a shutdown interrupts it), deleted, and the compacted copy is verified and
      published as before. Every audit fix stays (`backup.rs` docs). Tests:
      `a_database_with_free_pages_gives_a_smaller_backup` (8 MiB freed: backup under a quarter of the
      live file, `freelist_count` 0), `a_shutdown_stops_the_compaction`. On the bench database
      `db-maintenance` takes about +280 ms (924–1071 ms).
    - **main's 3675fa4.** The engine also deletes Bun's staging copies `sousvide-<time>.db.partial`
      (and SQLite files beside them) whose name's time is more than 6 hours old, never a recent one,
      `manual-…` or another name. `backup.verify.spec.ts` mirrored with a damage hook before
      verification: `rejects_a_copy_that_fails_integrity_check_and_leaves_every_backup_alone`,
      `leaves_every_backup_alone_when_integrity_check_fails_to_run`,
      `leaves_every_backup_alone_when_the_copy_fails_partway`, `rotates_normally_on_the_next_good_run`
      (every file compared byte for byte) and
      `deletes_staging_copies_abandoned_by_the_apps_job_and_only_those`.
    - **`sousvide-admin`.** `sousvide-engine --owned-features` prints the features the environment
      gives the engine; the image's wrapper exports them as `SOUSVIDE_ENGINE_OWNS` unless
      `SOUSVIDE_ENGINE=off`. With `migrations` owned the CLI never runs drizzle's migrator: it reads
      the file read-only (`src/server/db/migration-state.ts`) and refuses, exit 1 and unchanged, a
      missing database or one without every migration of this version. Without the engine it
      migrates as before. Tests: `migration-state.spec.ts` (runs the CLI each way),
      `prints_the_features_it_owns_for_the_admin_cli`.
    - Contract harness 1079 requests per profile, 0 mismatches.
  - **Open:** page latency in the m4a bench is load noise (p99 outside the jobs moved the same way);
    the gate should rerun maintenance on a quiet machine. A backup now needs twice the database's
    size in the backup directory at its peak (the raw copy and the compacted one). Switching back
    from the engine to Bun's job leaves the engine's `.sousvide-*.partial` files (only after a
    crash). An older CLI against a newer database isn't refused (drizzle doesn't either). Without the
    engine, `backup.ts` keeps audits 03, 04, 06, 21 and 27.

- **M4.b limits and the loopback (2026-12-12, `ak/m4-limits`).**
  - **Counted once.** A request the engine spends in Bun, then hands to Bun, names the keys it
    spent: `Call::forward` puts them in a request extension and the proxy sends
    `X-Sousvide-Spent` (a client's copy is dropped at the front door). Bun reads it only with the
    secret and serves the request with those keys counted (`countedOnce`, `rateLimit` skips each
    once). The History writes now spend `progress` first, as Bun does before its fetch, and forward
    stubs and unknown videos after it, so the invidious watch's extra read went. Contract: the
    `progress` bursts of `library` and `invidious-auth` alternate engine-answered and forwarded
    writes; with Bun's skip disabled they fail from the 41st request (121 mismatches), and pass with
    it.
  - **The loopback spend.** Profiled first: `POST /api/engine/limits` through the `node:http`
    adapter and Astro's middleware topped out at ~11k req/s on Bun's one thread (p50 0.14 ms on one
    connection), the cap on `account-refresh`; the engine's own refresh work is ~0.06 ms. Now
    `start.ts` answers spends on a Unix socket (`SOUSVIDE_ENGINE_SOCKET`, a 0700 directory of the
    engine's; `Bun.listen`, one line per spend), and the engine keeps pooled connections and runs
    each exchange on the request's task, falling back to HTTP without a socket. The History writes
    spend while they read the row.
  - **Result** (`bench/results/m4b-engine.md` against `m3-ts.json`; load 3.6 at the start, 12 at the
    end): `account-refresh` 12771 → 28909 req/s, p50 0.53 → 0.24 ms, p99 1.77 → 0.76 ms (M3's
    engine: 10232 req/s, 0.64 ms); `library-progress` 9932 → 14541 req/s and `invidious-write`
    8380 → 8780 against M3's engine. The run's other cases are slower than M3's engine run, at
    twice the load; an A/B against the M3 binary at the same load (`account-write`, `hidden-write`)
    is even. Contract, every area: 1079 requests per profile, 0 mismatches; e2e 36/36.
  - **Open:** the invalidation and sign-in report calls still go over HTTP (not per request).
- **Rebase (2026-12-12).** `rust-experiment` was moved onto main (5 commits: the backup fix 3675fa4,
  its docs, a type cleanup, a dependency bump, the player cursor) by replaying every commit's own
  tree three-way with main's changes, merges included, so the merges keep their resolutions (a plain
  `rebase --rebase-merges` re-merged them and lost edits made inside them, such as M0's
  `net` → `forwarding` rename). The branch's diff against main is the old diff against its base.
- **M4 review** (Sol 6.1, three slices). Database and backups, and API parity: approved in round 1
  with no findings. Limits: round 1 found S1: a spend that timed out, or whose connection was lost
  after the write, may still land in Bun, and the engine then forwarded the request (Bun counted it
  again) or retried it on a new connection. Fixed in f700a2e (socket: only a failed write is
  retried or handed over; an exchange without an answer is a 503 `UNAVAILABLE`, `Retry-After: 5`,
  from the route's limit and from the handlers that forward on a failed spend). Round 2: still open
  over HTTP, where every error but a timeout counted as nothing spent; fixed in 6707908 (only a
  connection never made, `UpstreamError::Connect`, or a 4xx hands the request over). Round 3
  approved.
- **Gate result (2026-12-12, `bench/results/m4-engine.md`, TS and engine back to back, load 2.4–5):
  passed.**
  - Every API case beats the TS stack on p50, p99 and req/s. `account-refresh`, M3's one loss, is
    12737 → 42178 req/s (p50 0.53 → 0.18 ms); `library-progress` 4980 → 20165, `invidious-write`
    3594 → 12812, `subscriptions-read` 190 → 3702 (p50 37.2 → 2.02 ms), `api-json/history` 380 →
    3662, `auth-feed` p50 46.5 → 7.27 ms.
  - Media: `proxy-8mib` and `videoplayback-8mib` about +90% MiB/s, TTFB p50 −57%. Images: `/vi`
    3.6× req/s, warm transforms 4.3×.
  - Maintenance: p99 during the jobs 2425 → 14.5 ms, p99 outside them even; `db-maintenance` takes
    2419 → 2980 ms (the backup's compaction, off the live database). With the `videoId` indexes
    the TS stack's own `cache-prune` fell to 82 ms; the engine's, batched to give the write lock
    back, takes 327 ms.
  - Pages stay about +0.15 ms p50 (the hop); peak RSS of both processes together is about +8% on
    the page cases and −35% on maintenance.
  - Checks at the tag: cargo fmt, clippy and 450 tests; `bun run check`; `bun run test` (4237);
    the contract harness (private 1149, public 1149, invite 162 requests, 0 mismatches); e2e
    behind the release engine 36/36.
- **Open after M4:** the invalidation and sign-in report calls still use HTTP; library playlist
  pages and Invidious `video_thumbnails` still sign each URL alone (`aux_url`); without the engine,
  `backup.ts` keeps audit issues 03, 04, 06, 21 and 27; an older `sousvide-admin` isn't refused by
  a newer database. Kept as parity with Bun: the media routes' 2 s identity cache, Bun's 500 for a
  `PUT /api/subscriptions/<id>` while YouTube is down, and the per-process import gates.
