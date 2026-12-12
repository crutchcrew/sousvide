# Research: a hybrid backend with Astro for pages and a Rust engine for everything else

Written 2026-12-11 against `fix/no-unknown-parameters` (`5e86449`). Versions and project status in
section 6 were checked on the web on the same date. Everything else comes from reading this repository.

## TL;DR

- **It's feasible, in stages.** The end state is two processes in the same single container:
  - **`sousvide-engine`** (Rust, axum) is the front door. It handles TLS, limits, auth, the media
    and image bytes, the database, background jobs, imports and every JSON API.
  - **`sousvide-web`** (Bun) runs Astro SSR for HTML. It also exposes the YouTube-facing calls as
    internal endpoints on a Unix socket.
- **Leave the YouTube layer in TypeScript.** That means youtubei.js, googlevideo, bgutils-js with
  jsdom, and the player-script work. No Rust InnerTube client is maintained well enough to rely on:
  rustypipe hasn't had a release in about 20 months, and the crate on crates.io currently fails to
  decipher signatures. PO tokens and signatures depend on running Google's JS in a JS engine either
  way. The LuanRT libraries are fixed within days of a YouTube change; a Rust fork would be yours to
  maintain.
- **Most of the gain needs no YouTube code.** Two wins come early:
  - Video and image bytes stop passing through JS (`/player/proxy`, `/videoplayback`, `/vi`,
    `/ggpht`, `/sb`, `/_image`).
  - SQLite moves off the request thread. Today `bun:sqlite` is synchronous, and audit issue 22
    records daily cache cleanup stalling requests.
- **The biggest structural cost is on the Astro side.** 47 `.astro` files import server modules
  directly. They need a typed client that talks to the engine over a socket, and that seam should
  be built first, while everything is still TypeScript.
- **Decide on measurements, not taste.** `perf/load.ts` and the budgets in `perf/budgets.json`
  exist. Record event-loop lag, proxy throughput and RSS on the current stack first, then set the
  target each phase must meet.

## 1. What the backend is today

| Area                               | Location                            | Non-test TS lines                 | Notes for a port                                                                                                                  |
| ---------------------------------- | ----------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Player / playback                  | `features/player/server`            | ~5,060                            | Byte proxy, SABR reload, PO tokens (jsdom), HLS rewrite, DASH manifests, storyboards, AirPlay, transcripts                        |
| JSON API (`/api`)                  | `pages/api`                         | ~3,850 (86 routes)                | Thin routes over feature modules                                                                                                  |
| Invidious-compatible API           | `pages/api/v1` + `server/invidious` | ~930 + ~1,990                     | Has explicit arktype **contracts** in `server/invidious/contracts`, which make good parity tests                                  |
| Auth                               | `server/auth`                       | ~3,370                            | HS256 JWT access tokens (jose), refresh rotation, pairing codes, Invidious tokens, CSRF, sign-in backoff; Bun.password (argon2id) |
| Library                            | `features/library/server`           | ~3,090                            | Playlists, ratings, history, cache prune, video backfill                                                                          |
| Imports                            | `features/import/server`            | ~2,530                            | Takeout zip streaming, CSV, OPML, FreeTube, Invidious; NewPipe (a SQLite file inside a zip)                                       |
| Search / channel / feed / comments | `features/*/server`                 | ~2,440 / ~2,120 / ~2,150 / ~1,310 | Mostly YouTube parsing plus SQLite caching; the feed ranks its recommendations in SQL and in-process                              |
| Infra                              | `server/*`                          | rest of ~46k                      | Config, limits (639), metrics, lifecycle and drain, jobs runner, backup, compression, image cache and transform (sharp)           |

Facts that shape the design:

- **Process.** `bun src/start.ts` checks the TLS settings, starts an optional HTTP redirect, then
  imports the Astro Node standalone entry. Jobs are side-effect imports, which the middleware loads
  on the first request.
- **Database.** A single `bun:sqlite` connection (WAL, `busy_timeout=5000`, `synchronous=NORMAL`)
  with Drizzle. Migrations are drizzle-kit folders under `src/db/migrations/<timestamp>_<name>/migration.sql`,
  tracked in `__drizzle_migrations`.
- **The middleware does most of the cross-cutting work.** It handles session and bearer resolution,
  CSRF and origin checks, compression, request metrics, anonymous budgets, drain and the CSP
  upgrade.
- **The browser already talks HTTP to the backend.** Svelte islands call `/api/*`, so those calls
  can move to Rust without touching the front end. Only the server-rendered `.astro` pages are
  coupled in-process.
- **No SSE and no WebSockets on the server.** That keeps the reverse proxy simple.
- **378 `*.spec.ts` files test TS internals and won't carry over.** What does carry over:
  - the 14 Playwright e2e specs;
  - the Invidious contracts;
  - the `canary` probes.

## 2. Architecture options

| Option                                               | Shape                                                                                                                                                                   | Verdict                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Astro in front**                                | Astro 7's new `src/fetch.ts` (Advanced Routing, Hono-compatible) forwards `/api/*` and friends to Rust and renders the rest                                             | Good **first step** only if you want zero change in deployment. Video bytes still go through Bun, which removes the main benefit.                                                                                                                                          |
| **B. Rust in front** (recommended)                   | axum handles every request. It serves engine routes itself and reverse-proxies the rest (HTML, `/_astro/*`, `/_server-islands/*`, `/docs`) to Astro over a Unix socket. | Bytes never touch JS. One place for TLS, limits and metrics. The catch-all proxy makes it a strangler fig: start with 100% pass-through, then take over one route at a time.                                                                                               |
| C. napi-rs addons inside Bun                         | Rust `.node` modules for CPU leaves (image resize, Takeout parsing)                                                                                                     | A useful **tactical** option, not an architecture. Bun's N-API mostly works, but there are open late-2026 bugs (RSS growth with napi-rs addons #49204, a finalizer segfault #41655), and calls have to stay coarse. Prisma left its Rust engine because of boundary costs. |
| D. Astro SSR inside a Rust host (deno_core / ssr-rs) | —                                                                                                                                                                       | Rejected. Nothing targets Astro, and you would have to shim the Node adapter's Web APIs yourself.                                                                                                                                                                          |
| E. Static Astro, Rust serves everything              | —                                                                                                                                                                       | Rejected. It drops SSR, which you want to keep.                                                                                                                                                                                                                            |

### Target topology (B)

```
              ┌─────────────────────── one container ────────────────────────┐
 browser ──TLS──▶ sousvide-engine (Rust, PID 1 via tini)                       │
              │    axum + tower: limits, CSRF/origin, session JWT verify,      │
              │    compression, metrics, drain                                  │
              │    ├─ /player/proxy, /videoplayback, /vi, /ggpht, /sb ── reqwest stream ─▶ googlevideo / ytimg
              │    ├─ /_image, /img, /avatars ── libvips / image cache          │
              │    ├─ /api/*, /api/v1/*, /feed/*.xml, /metrics, /healthz        │
              │    ├─ jobs (tokio), backup, prune, imports                      │
              │    ├─ SQLite (rusqlite: 1 writer + reader pool, spawn_blocking) │
              │    └─ everything else ──UDS──▶ sousvide-web (Bun)               │
              │                                  ├─ Astro SSR (HTML)            │
              │         ◀──UDS── engine client ──┤  pages read data via engine │
              │    ──UDS──▶ /_yt/* ──────────────┴─ youtubei.js, googlevideo,   │
              │                                     bgutils-js + jsdom          │
              └───────────────────────────────────────────────────────────────┘
```

### Seams between the processes

- **Transport.** Unix domain sockets under a private `0700` directory. axum and hyper serve on UDS,
  and Bun's `fetch` accepts `unix:`.
  - The `@astrojs/node` standalone server listens on host and port only.
  - Either run the adapter in `middleware` mode under `Bun.serve({ unix })`, or bind
    `127.0.0.1:<random port>`.
- **Who is calling.** The engine creates a random secret at boot and passes it to the child through
  an inherited file descriptor or environment variable. Every internal request carries it, and both
  sides reject requests without it.
- **The signed-in user.** Once the engine resolves the session, it forwards an `x-sousvide-user`
  header (id, role, session id, preferences version) signed with that secret. Astro trusts the
  header instead of opening SQLite. `locals.user` comes from it, and Astro's own session code goes
  away.
- **Shared types.** Make Rust the source of truth and generate the TS types with `specta` or
  `ts-rs`. During the transition, also export the arktype contracts as JSON Schema
  (`toJsonSchema()`) and validate both implementations against them.
- **Supervision.**
  - The engine spawns `bun dist/web.mjs`, health-checks it, restarts it with backoff, forwards
    SIGTERM, and drains both processes in order.
  - Keep `tini` as PID 1 so zombie processes get reaped.
  - The README's promise of "one Docker container" still holds.

## 3. Mapping modules to Rust

| Today (TS)                                                                                                                                               | Rust                                                                                                                                                                                                               | Phase                  | Difficulty                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start.ts`, `http-redirect.ts`, TLS, `lifecycle.ts`, `compression.ts`, `metrics.ts`, `client-address.ts`                                                 | axum 0.8, hyper 1, tower-http 0.7 (compression, timeout, limit), rustls, metrics-exporter-prometheus 0.19                                                                                                          | 1                      | Low. Keep **metric names identical**, because `deploy/grafana-dashboard.json` and `prometheus-alerts.yml` depend on them.                                                                               |
| Catch-all reverse proxy to Astro                                                                                                                         | hyper client over UDS; forwards Host, X-Forwarded-*, streaming bodies                                                                                                                                              | 1                      | Low. Astro's trust-proxy setting must then trust only the engine.                                                                                                                                       |
| `features/player/server/proxy.ts`, `proxy-quota.ts`, `ticket-gate.ts`, `lib/playback-ticket.ts`, `server/auth/signed-urls.ts`, `invidious-media.ts`      | reqwest 0.13 streaming → axum `Body::from_stream`; HMAC (`hmac`/`sha2`)                                                                                                                                            | 1                      | Low to medium. Port the allow-list, Range handling, quotas and logging exactly.                                                                                                                         |
| `image-transform.ts`, `image-cache.ts`, `image-endpoint.ts`, `avatar.ts`, `/vi`, `/ggpht`, `/img`                                                        | `libvips` 2.3 (closest to sharp) **or** `image` 0.25 + `fast_image_resize` 6 + `webp` / `libwebp-sys` for lossy WebP                                                                                               | 1                      | Medium. The pure-Rust `image-webp` encodes lossless only. `/_image` must accept Astro's query format and enforce `remotePatterns` (`i.ytimg.com`). Port the cache-ownership fix from audit 01 / PR #19. |
| `server/db/*` and migrations                                                                                                                             | rusqlite 0.44 (one writer connection, reader pool, `spawn_blocking`), sea-query 1.0 or hand-written SQL; a ~50-line migrator of your own that reads the **drizzle folders and `__drizzle_migrations`** as they are | 2                      | Medium. Keep drizzle-kit as the schema tool, or move schema authoring to SQL files. sqlx 0.9.1 rejects files outside its naming scheme, and refinery wants `V{n}__` names.                              |
| `server/jobs/runner.ts`, `backup.ts`, `prune-cache.ts`, session sweep, `db-maintenance`, `aislist-job.ts`, `feed-events-prune`                           | `tokio::time` interval loops (no framework needed); `rusqlite::backup` for online backups                                                                                                                          | 2                      | Medium. This fixes the event-loop stall in audit 22 by design. Re-run the backup drills from audits 02–06 and 21 against the new code.                                                                  |
| `features/import/server/*`                                                                                                                               | `zip` 9 (sync, in `spawn_blocking`), `csv`, `quick-xml` 0.42 (OPML), serde_json, rusqlite (read-only NewPipe database)                                                                                             | 3                      | Medium. Streaming and memory limits improve. Temporary files get an explicit mode `0600`, which closes audit 26.                                                                                        |
| `server/auth/*`, `csrf.ts`, `signin-backoff.ts`, `limits.ts`, `password-work.ts`, `invites.ts`                                                           | jsonwebtoken 12 (HS256, same `kid`s and keys), `argon2` (verifies Bun.password's PHC `$argon2id$` hashes as is), `governor` or a hand-rolled token bucket                                                          | 1 (verify) / 3 (issue) | Medium to high: security-critical. Verification moves in phase 1 so that engine routes can authenticate. Issuing, refresh rotation and pairing move in phase 3.                                         |
| Library, ratings, history, playlists (`fractional-indexing`), hidden, feed (DB parts), comment store and cursors                                         | rusqlite + SQL ported 1:1                                                                                                                                                                                          | 3                      | Medium. Mostly SQL. The feed's ranking logic (1.6k lines) is the largest single piece.                                                                                                                  |
| `/api/v1/*` Invidious surface, Atom feeds                                                                                                                | axum + serde, validated against the arktype contracts                                                                                                                                                              | 3                      | Medium. It's broad but mechanical once the data layer exists.                                                                                                                                           |
| `youtubei.js` parsing (search, channel, playlist, comments, `/next`), `googlevideo` SABR reload, `po-token.ts` (bgutils + jsdom), player-script decipher | **Stays in Bun** behind `/_yt/*` with coarse, normalized DTOs                                                                                                                                                      | 4 (only if justified)  | High. See section 5.                                                                                                                                                                                    |

## 4. Phased plan (strangler fig)

Each phase ships on its own and keeps the existing e2e suite green.

**Phase 0: create the seams (TS only, ~1–2 weeks)**

- **Front-end side.** Add a `#/engine` client module with typed functions returning plain DTOs,
  backed in-process by today's server code. Make the 47 `.astro` files use only it; one boundaries
  rule enforces that (`entry` → `engine` only).
- **YouTube side.** Draw the same line around YouTube access: a `yt` facade with coarse calls
  (`player(id)`, `channelTab(id, tab, cursor)`, `search(q, filters, cursor)`, `comments(id, list,
  cursor)`, `mintPoToken(binding)`, `reloadSabr(...)`) returning JSON-serializable shapes.
- **Baseline.** Measure the current stack with `perf/load.ts` plus event-loop lag, proxy MB/s and
  RSS.

**Phase 1: Rust front door, media and images (~3–5 weeks)**

- **Pass-through first.** The engine starts as a pure pass-through to Astro, and the Docker image
  ships both binaries (static musl Rust; `cargo zigbuild` for amd64 and arm64).
- **Take over the routes.** Then the engine takes the byte routes, `/_image`, `/healthz`, `/readyz`
  and `/metrics`, plus TLS and the HTTP redirect.
- **Auth.** The engine verifies JWT access cookies and bearer tokens read-only. On an expired access
  token it passes the request to Astro, which still owns refresh.
- **Exit criterion.** Video throughput and RSS under `perf/load.ts` beat the baseline, with
  identical metrics output.

**Phase 2: the engine owns SQLite and jobs (~3–4 weeks)**

- **Migrations.** The engine runs them at startup, before it spawns Bun.
- **Writes.** Bun keeps a connection only for paths that haven't moved. SQLite WAL across processes
  on one host is supported; keep `busy_timeout`, and expect occasional `SQLITE_BUSY` under heavy
  imports until writes have moved.
- **Jobs.** All jobs move to tokio.
- **Exit criterion.** No request-latency spikes during `cache-prune` and backup, and the restore
  drills pass.

**Phase 3: data APIs, auth issuance and imports (~6–10 weeks)**

- **Port order:** imports, then library and playlists, then auth issuance, then the feed and the
  Invidious `/api/v1`.
- **Shadow mode.** For each GET JSON route, the engine can compute its response alongside the TS
  route, diff the two, and log mismatches before switching over.
- **The Bun side shrinks.** It ends up as Astro pages plus `/_yt/*`.

**Phase 4 (optional): the YouTube layer**

- **Rust takes over orchestration only.** It calls `/_yt/*` for parsed data, keeps the caching and
  storage logic itself, and leaves the parsers in TS.
- **Revisit native Rust later.** Consider it only if a Rust client shows sustained releases (watch
  `moderntube/innertube-rs`, the Piped fork of rustypipe, and `rustypipe-botguard`). Signatures and
  PO tokens would still need an embedded JS engine (rquickjs plus yt-dlp's `ejs` solver). Treat
  that as a separate project with its own canary gate.

The week estimates are rough. They assume one engineer fluent in both languages, and they exclude
review time.

## 5. Why the YouTube layer should stay in JS

- **Clients.** The rustypipe crate 0.11.4 (Apr 2025) currently fails to decipher signatures (#75),
  and its fixes sit on an unreleased branch. rusty_ytdl hasn't had a release since 2024. The newer
  ports (`caya8205-2/innertube-rs`, `moderntube/innertube-rs`) are a few months old with single-digit
  stars.
- **Signatures and n-param.** The ecosystem has moved to running YouTube's own player JS in a real
  engine (yt-dlp now needs Deno plus `ejs`; youtubei.js v16+ uses AST extraction). A Rust client
  would still embed QuickJS or V8.
- **PO tokens.** BotGuard has to run in a DOM-like environment whose global layout is itself part of
  the fingerprint. The Rust options are `rustypipe-botguard` (deno_core + jsdom, no release since
  Aug 2025) and `botguard-rs` (rquickjs + a generated DOM shim, two months old). The
  `bgutil-ytdlp-pot-provider` sidecar is GPL-3.0 and fixed an RCE advisory in Sep 2026, so don't
  adopt it casually.
- **SABR.** No mature Rust implementation exists. You would be porting googlevideo yourself.
- **Upkeep.** Moving this layer means taking on YouTube breakage response, which the LuanRT
  libraries currently do for you.

## 6. Ecosystem snapshot (checked 2026-12-11)

| Concern                           | Pick                                                                  | Version                                  |
| --------------------------------- | --------------------------------------------------------------------- | ---------------------------------------- |
| HTTP                              | axum / hyper / tokio / tower-http / reqwest                           | 0.8.9 / 1.13.1 / 1.54.2 / 0.7.1 / 0.13.5 |
| SQLite                            | rusqlite (+ deadpool-sqlite or hand-rolled pool)                      | 0.44.0                                   |
| Query building                    | sea-query (optional)                                                  | 1.0.2                                    |
| Images                            | libvips bindings, or image + fast_image_resize + webp                 | 2.3.0 / 0.25.10 + 6.2.0 + 0.3.1          |
| Zip / XML                         | zip / quick-xml                                                       | 9.9.0 / 0.42.0                           |
| JWT / passwords                   | jsonwebtoken / argon2                                                 | 12.0.0 / —                               |
| Protobuf (if SABR is ever needed) | prost                                                                 | 0.14.6                                   |
| Metrics                           | metrics-exporter-prometheus                                           | 0.19.0                                   |
| Astro                             | 7.5.1 (`src/fetch.ts` Advanced Routing, route caching, Rust compiler) | —                                        |
| napi-rs (option C)                | napi 3.17.0; Bun 1.4.5 N-API                                          | —                                        |

Not verified:

- reqwest 0.13's default TLS backend;
- the crypto-backend feature that jsonwebtoken 12 requires;
- Astro 7's docs for server islands and Actions;
- how Bun's threadsafe functions behave under load.

## 7. Costs and risks to weigh

- **Two languages for contributors.** sousvide is AGPL and invites contributions, and most JS
  contributors won't touch Rust. The AGENTS.md rule ports cleanly:
  - Enable clippy pedantic in `[workspace.lints]`.
  - Forbid bare `#[allow]` (`clippy::allow_attributes`).
  - Require `#[expect(lint, reason = "…")]`, which is the Rust form of "scope the suppression and say why".
- **Build and release.** Builds move to cargo plus Bun across two architectures. CI time and image
  layers grow, while the runtime image barely changes, since it still needs Bun.
- **Duplication.** During phases 1–3, auth verification, limits and some SQL exist twice. Shadow
  diffing and the shared contracts are what keep the two copies honest.
- **Operations.** There are two processes to supervise and drain, and logs from both have to keep
  the current format, which the Agent Skills in `skills/` describe for operators.
- **Gain to prove.** If phase 1 doesn't move the measured numbers, stop there. Phase 0's seams and a
  Rust media and image edge are worthwhile on their own.

## 8. Suggested first experiments (a few days each)

1. **Proxy spike.** An axum pass-through in front of the current build, plus the
   `/player/proxy` relay in Rust. Compare MB/s, p99 time to first byte and RSS with
   `perf/load.ts`.
2. **Database spike.** Run `cache-prune` and backup from a rusqlite binary against a seeded
   `perf/seed.ts` database while Bun serves traffic, and measure request latency during the run.
3. **Seam spike.** Move three `.astro` pages (home, watch, history) onto a `#/engine` client and
   check how much changes.
4. **Contract spike.** Export the Invidious arktype contracts to JSON Schema, generate Rust types
   with `typify`, and validate one `/api/v1/videos/:id` response from each side.
