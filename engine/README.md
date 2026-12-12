# sousvide-engine

The Rust front door for sousvide (experimental, see [PLAN.md](PLAN.md)). It is the only public
listener: it terminates TLS, runs the Bun/Astro server (`bun src/start.ts`) as a supervised child on a
loopback port, and forwards every request it doesn't answer itself to that child. Today it answers
`/metrics`, `/healthz`, `/readyz`, the image routes ([below](#image-routes)) and the media routes, and
forwards everything else. It also owns the SQLite database: it migrates it before Bun starts and
closes it after Bun has exited ([below](#the-database-feature-migrations)).

```
client ──HTTP(S)──▶ sousvide-engine :7676 ──HTTP/1.1──▶ bun src/start.ts 127.0.0.1:7677
                    (TLS, redirect, HSTS,                (unchanged app: pages, API,
                     metrics, health, watchdog)           media, jobs, database)
```

## Running it in development

```sh
bun install && bun run build:app   # the child serves the built app (dist/)
cd engine
source ~/.cargo/env
cargo build -j4
cd ..
engine/target/debug/sousvide-engine   # http://localhost:7676, Bun on 127.0.0.1:7677
```

The engine finds the app in `.`, `packages/app` or `../packages/app` (whichever has `src/start.ts`),
so it runs from the repository root, from `engine/` or from `packages/app`. Set `SOUSVIDE_WEB_DIR` to
run it from anywhere else. Everything else is configured as for the app alone: put the usual
`SOUSVIDE_*` settings in the environment and the engine passes them on.

The end-to-end suite runs behind the engine with `E2E_ENGINE=1` (the debug build) or
`E2E_ENGINE=<path to a binary>`:

```sh
cd engine && cargo build -j4 && cd ../packages/app
E2E_ENGINE=1 bun run e2e
```

Checks: `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` and
`cargo test --locked`. The integration tests in `tests/front_door.rs` run the engine binary in front of
the test binary itself, which `SOUSVIDE_WEB_COMMAND` starts as a fake web process.

## Settings

### Shared with the app

The engine reads these with the same rules as `packages/app/src/server/config.ts`: an empty value
counts as unset, `NODE_ENV=production` turns an invalid value into `Invalid configuration:` and exit 1,
and otherwise it prints the same warning and uses the default. Pre-`SOUSVIDE_` names are reported the
same way. The child validates the whole environment again on its own.

| Variable                                                     | What the engine does with it                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `SOUSVIDE_HOST`, `HOST`                                      | Address of the public listener (default `localhost`, as the Node adapter)      |
| `SOUSVIDE_PORT`, `PORT`                                      | Port of the public listener (default 7676, as `adapterPort`)                   |
| `SOUSVIDE_TLS_CERT_PATH`/`_KEY_PATH`                         | TLS with rustls; both files must be readable at boot, as in `src/start.ts`     |
| `SOUSVIDE_HTTP_REDIRECT_PORT`                                | Plain-HTTP listener that answers every request with a 308 to the public origin |
| `SOUSVIDE_PUBLIC_ORIGIN`                                     | Redirect target; an `https:` origin makes the site HTTPS (HSTS)                |
| `SOUSVIDE_TRUST_PROXY`                                       | Proxies whose `X-Forwarded-For` the engine believes (rules of `clientIp`)      |
| `SOUSVIDE_HSTS`, `_HSTS_MAX_AGE`, `_HSTS_INCLUDE_SUBDOMAINS` | The `Strict-Transport-Security` header the engine sends                        |
| `SOUSVIDE_METRICS_TOKEN`                                     | Bearer token for `/metrics` and `/readyz` details                              |
| `NODE_ENV`                                                   | `production`: strict validation, and `/metrics` closed without a token         |

With the `proxy` feature the media routes read more of them, with the same defaults and without
warnings of their own (the child prints those): `SOUSVIDE_ACCESS`, `SOUSVIDE_ENABLE_INVIDIOUS_API`,
`SOUSVIDE_PROXY_DAILY_BYTES`, `SOUSVIDE_AUTH_SECRETS` (else the `auth-secret` file in
`SOUSVIDE_DATA_DIR`), `SOUSVIDE_DATABASE_PATH` (relative to `SOUSVIDE_WEB_DIR`, as the child resolves it),
and in bench mode (`SOUSVIDE_BENCH=1`) `SOUSVIDE_UPSTREAM_OVERRIDE`, whose invalid value stops the
engine as it stops the app. The database layer reads `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_MIGRATIONS_PATH`
and `SOUSVIDE_DATA_DIR` the same way (relative paths against `SOUSVIDE_WEB_DIR`), and the
`db-maintenance` job `SOUSVIDE_BACKUP_DIR` (default `backups/` beside the database).

### The engine's own

| Variable                            | Default                  | Meaning                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_WEB_PORT`                 | `7677`                   | Loopback port of the Bun child; must differ from the public and redirect ports                                                                                                                                                                                                             |
| `SOUSVIDE_WEB_DIR`                  | found as described above | Directory the child runs in (`/app/packages/app` in the image)                                                                                                                                                                                                                             |
| `SOUSVIDE_WEB_COMMAND`              | `bun src/start.ts`       | Another child command, run as `/bin/sh -c 'exec <command>'` (tests)                                                                                                                                                                                                                        |
| `SOUSVIDE_WEB_LIVENESS_INTERVAL_MS` | `10000`                  | How often the watchdog checks the child once it answered; `0` turns it off                                                                                                                                                                                                                 |
| `SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS`  | `5000`                   | How long a check waits for an answer, and a hung child for SIGTERM                                                                                                                                                                                                                         |
| `SOUSVIDE_WEB_LIVENESS_FAILURES`    | `3`                      | Checks in a row without an answer that make the engine restart the child                                                                                                                                                                                                                   |
| `SOUSVIDE_ENGINE`                   | on                       | Image only: `off` runs `bun run src/start.ts` without the engine                                                                                                                                                                                                                           |
| `SOUSVIDE_ENGINE_FEATURES`          | every feature            | Comma list of the features the engine serves (`proxy`, `images`, `migrations`, `jobs:db-maintenance`, `jobs:session-sweep`, `jobs:cache-prune`, `jobs:feed-events-prune`, `api:hidden`, `api:subscriptions`, `api:library`, `api:account`, `api:imports`, `api:invidious-auth`), or `none` |

### What the child gets

The engine passes its environment on, with these changes:

- `HOST`/`SOUSVIDE_HOST` = `127.0.0.1`, `PORT`/`SOUSVIDE_PORT` = `SOUSVIDE_WEB_PORT`.
- No `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH`, `SOUSVIDE_HTTP_REDIRECT_PORT`,
  `SERVER_CERT_PATH` or `SERVER_KEY_PATH`: the engine owns TLS and the redirect.
- `SOUSVIDE_TRUST_PROXY=127.0.0.1,::1`: the engine is the only proxy the child needs to trust, and it
  has already resolved the client with the real list.
- `SOUSVIDE_ENGINE_SECRET`: 32 random bytes in hex, new on every boot.
- `SOUSVIDE_ENGINE_OWNS`: the features the engine has taken over (`SOUSVIDE_ENGINE_FEATURES`);
  `engineOwns()` in `packages/app/src/server/engine.ts` reads it.
- `SOUSVIDE_ENGINE_TLS=on` when the engine terminates TLS, so `config.https` stays true: cookies keep
  `Secure` and the `__Host-` prefix, and the CSP keeps `upgrade-insecure-requests`.
- `SOUSVIDE_ENGINE_SOCKET`, when the engine serves an API area: the Unix socket (in a fresh 0700
  directory under the temp directory, removed on exit) where the child answers the engine's limit
  spends ("Rate limits" below). A value in the engine's own environment is replaced.

## Trust model

- **One proxy hop, authenticated.** The child listens on loopback only. Every request the engine
  forwards carries `X-Sousvide-Engine: <secret>`; the engine replaces whatever a client sent under that
  name, and under `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Sousvide-Probe` and
  `X-Sousvide-Spent`.
- **The client address** is derived once, by the engine, with the rules of `clientIp` in
  `src/server/limits.ts`: the socket peer, or, when the peer is in `SOUSVIDE_TRUST_PROXY`, the nearest
  untrusted `X-Forwarded-For` hop read from the right. The engine forwards only that address.
- **The child believes the forwarding headers only with the secret.** Behind the engine
  (`SOUSVIDE_ENGINE_SECRET` set), `clientIp` ignores `X-Forwarded-For` on a request without the
  matching secret, and `siteOrigin` (CSRF) takes the scheme from `X-Forwarded-Proto` only with it. Any
  other local process that reaches the child's port is seen as `127.0.0.1` on plain HTTP.
- **Host** passes through unchanged (from `:authority` for HTTP/2 clients), so the CSRF origin check
  sees what the browser sent, as it does without the engine.
- **Without the engine** `SOUSVIDE_ENGINE_SECRET` is unset and the app behaves exactly as before.

## Who sends what

- **HSTS is the engine's.** It sends `Strict-Transport-Security` on every response of the public
  listener when the site is HTTPS (TLS here or an `https:` public origin) and `SOUSVIDE_HSTS` is on,
  replacing any the child sent. Behind the engine the child's `config.hsts` is off, so the header is
  never sent twice.
  - For pages and the API this is exactly what users had: the app's middleware sends the same value
    under the same condition (`config.https && SOUSVIDE_HSTS=on`) on every response it handles.
  - The engine also sends it where the middleware never ran: static assets the adapter serves
    (`/_astro/*`, `/favicon.ico`), `/metrics`, `/healthz`, `/readyz` and its own 502/503 answers.
    That is harmless and arguably better: browsers apply HSTS host-wide from any HTTPS response, and
    ignore it on plain HTTP (RFC 6797 §8.1), so it can't pin a site that isn't HTTPS.
  - The plain-HTTP redirect listener never sends it, as before.
- **Security headers** (`Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`,
  `Cross-Origin-Opener-Policy`) still come from the child's middleware on forwarded responses; the
  engine adds the same set to the responses it makes itself (health routes, 502 and 503).
- **Hop-by-hop headers** (`Connection` and what it names, `Keep-Alive`, `Transfer-Encoding`, `TE`,
  `Trailer`, `Upgrade`, `Proxy-Connection`) are dropped in both directions. Bodies stream both ways
  without buffering; `Range`, `HEAD`, chunked bodies and repeated `Set-Cookie` pass through.

## Routes the engine answers

- **`/metrics`** follows `src/pages/metrics.ts` exactly: with `SOUSVIDE_METRICS_TOKEN`, only
  `Authorization: Bearer <token>`; in production without one, nobody; otherwise only a direct loopback
  scrape without forwarding headers. Refusals are an empty 404. The body is the child's exposition
  (scraped internally with the token, or as a loopback scrape) with the engine's series merged in:
  one `# TYPE` per family, a series both define summed.
  - `sousvide_http_requests_total{method,route,status}` and
    `sousvide_http_request_duration_seconds{route}`: same names, labels and buckets as the
    middleware, for the routes the engine answers (`/healthz`, `/readyz`). The child leaves the
    engine's internal probes (`X-Sousvide-Probe` with the secret) out of its own counts.
  - `sousvide_engine_child_restarts_total`, `sousvide_engine_child_up`,
    `sousvide_engine_proxy_errors_total{reason="unavailable"|"upstream"}`,
    `sousvide_engine_in_flight_requests`.
  - `sousvide_engine_child_liveness_failures_total` (watchdog checks that got no answer in time) and
    `sousvide_engine_child_hangs_total` (children the watchdog stopped). Alert on any increase of the
    second; the first alone is a child that was briefly stuck and recovered.
- **`/healthz`** is the child's answer (`ok v…`, or `error v…` with 503 when its database is down), or
  `error v<app version>` with 503 when the child isn't answering.
- **`/readyz`** is the child's answer, details included for a token holder, or `degraded` with 503
  (`{"status":"degraded","checks":{"web":false}}` with the token) when the child isn't answering.
- **Any other method** on these paths, and every other path, goes to the child.
- **While the child is starting or restarting**, forwarded requests get a 503 with `Retry-After: 5`;
  a request the child drops without answering gets a 502.

## Image routes

With the `images` feature (on unless `SOUSVIDE_ENGINE_FEATURES` leaves it out) the engine answers
`/_image`, `/vi/*`, `/ggpht/*`, `/img/*` (with `/img/usr/*`) and `/avatars/:userId/:etag.webp` itself,
in `src/images/`. Each route ports its Astro page and the middleware's part of it: allow-lists and
path checks, status codes and bodies, `Cache-Control`, `ETag` and `304`, the security headers, CORS on
the Invidious routes, `Cross-Origin-Resource-Policy` on `/img` and `/avatars`, the access gate and
the public-mode anonymous budget for `/_image` (the shared `limits` module, keyed by the client
address resolved with `SOUSVIDE_TRUST_PROXY`). Request metrics use the middleware's names with the
Astro route patterns as labels.

**Bun still answers** anything the engine can't decide exactly as the app would: other methods,
paths with `%` or an empty segment, a local `/_image` source (Astro's own assets), a cross-site
navigation with `next`, Invidious credentials (`Authorization`, `SID`) on `/vi` and `/ggpht`, API
tokens, an access token that must be refreshed first, a signed-out visitor on a private instance,
an invalid thumbnail signature, and an avatar when the database can't be read. The request is
forwarded unchanged and the app answers it as before.

**`/_image`** transforms the remote sources the app allows (`https://i.ytimg.com`, the rendered
widths and sizes, WebP) as sharp does through Astro: EXIF orientation, cover-crop centred as sharp
centres it, never enlarged, Lanczos3, WebP at quality 80 and effort 4 (libwebp, built from source by
the `webp` crate), a source in another format or one that fails to decode passed through. Decoding
and resizing are pure Rust (`image`, `fast_image_resize`); libvips was not used, to keep the static
musl build simple, and the measured cost is the encoder's either way. Results are within about 2% of
sharp's sizes, 38-46 dB PSNR against sharp's output. One transform per key runs at a time (later
requests wait for it, and it finishes for the cache even if they leave), transforms share one
blocking worker per CPU, and redirects are followed only within the allow-list. Unlike the app, a
cached transform answers `If-None-Match` with `304`.

**The cache** is the app's: same directory (`SOUSVIDE_IMAGE_CACHE_DIR`), same file names
(`sha256(key).<format>`, written to `.tmp` and renamed), same `SOUSVIDE_IMAGE_CACHE_BYTES` budget and
least-recently-used eviction, the same `ETag`. A cache written by one is served by the other. While
the engine owns images, the Bun child transforms the requests it is still sent without touching the
directory, so only one index ever evicts from it.

**Thumbnails** (`/vi`, `/ggpht`, `/img`) stream from Google with the app's headers; `404` stays `404`
and anything else that isn't a raster image is a `502`. Upstream requests send nothing from the
client, don't follow redirects, have a 10-second deadline, reuse IPv4 connections, and in bench mode
go to `SOUSVIDE_UPSTREAM_OVERRIDE`.

**SQLite.** Avatars, and the two session reads the access gate needs (a user's role, whether a
session is revoked; cached for 2 seconds), come from the engine's shared database handle
([below](#the-database-feature-migrations)): its read-only connections, on the blocking pool. WAL lets
them read while Bun writes.

## The media routes (feature `proxy`)

With `proxy` on, the engine relays video bytes itself, ported from
`features/player/server/proxy.ts`, `invidious-media.ts` and `airplay.ts` (code in `src/media/`):

| Route                                     | Served by the engine                                                |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `GET`/`HEAD`/`POST /player/proxy/*`       | everything after the middleware's own refusals (see below)          |
| `GET`/`HEAD /videoplayback`               | requests with a valid signature for an allowed googlevideo target   |
| `GET`/`HEAD /player/<id>/airplay/…/seg.*` | segments with a valid signature (`master`/`media.m3u8` stay in Bun) |

The answers are the app's, byte for byte where it matters: the `ALLOWED_TARGETS` list, `__host` and
Astro's path decoding, the forwarded headers both ways, up to three redirects each checked against the
list, 60 s per hop including the body, the `proxy` (120, 4/s) and `airplay` (500, 4/s) buckets, six
streams per subject, the daily byte budget, the ticket gate, the `[proxy]` and `[sabr]` log lines on
stdout, the 401/404/405/413/429/502 bodies, the middleware's security headers, CSP upgrade, CORP and
bearer challenge, and `/videoplayback`'s CORS headers. The upstream client is HTTP/1.1 over IPv4 with
pooled keep-alive connections, like `node:https`; a client that hangs up ends the upstream request.

**What still goes to Bun.** The engine answers only what it can decide exactly as the app would, and
forwards everything else untouched, so the app's answer stands: a request whose identity Bun must
settle (an expired access cookie next to a refresh cookie, Basic credentials, the legacy `session`
cookie, a database the engine can't read, no `auth-secret` yet), a CSRF failure, a private
instance's anonymous visitor, a bad `/videoplayback` or AirPlay signature or target, a path Astro
would decode differently or that carries a pairing-code redirect, other methods and `OPTIONS`. Bun
also keeps the routes that need youtubei.js or rewrite their body: AirPlay playlists, live VP9
segments, storyboard sheets and `/sb/*` (an image relay that shares `proxyImage` with `/vi`, so it
moves with the `images` feature).

**Who owns the limits.** The engine owns the `proxy` and `airplay` buckets, the stream slots and the
daily byte budget for every request it serves. Bun keeps its own copies for what it still answers
(the forwarded requests above and live VP9 segments), so a subject's budget is split between the
processes only for those, which are rare (a refresh happens once per access token, every ten
minutes). `sousvide_proxy_bytes_total` and `sousvide_proxy_streams` are exported by both processes and
summed by the merged `/metrics`; the request series carry the same `route` labels as the app's
(`/player/proxy/[...path]`, `/videoplayback`, `/player/[id]/airplay/[exp]/[sig]/[name]`).

**Who the user is.** Identity is resolved with the M0.c resolver against the shared database handle's
read-only connections (WAL mode, so Bun's writes never wait on them), with lookups cached for 2 s; a
cache miss runs on a blocking thread. Bumping an API token's `lastUsedAt` goes through its writer. A revoked session therefore stops
working here up to 2 s after Bun revokes it. Signed `/videoplayback` and AirPlay URLs name their
user themselves, so the engine doesn't resolve one for them, and Bun's side effects of a resolution
(rotating cookies, deleting the legacy cookie, touching an API token's `lastUsedAt`) don't happen on
those requests; on `/player/proxy` they happen as in the app, or the request goes to Bun.

**SABR.** `POST /player/proxy/videoplayback` responses are scanned as the app scans them. When one
shows YouTube ignored a PO token, the engine posts the token to Bun's
`POST /api/engine/po-token-ignored` (which only the engine can call), where the minter lives.

**Differences from the app.** The app's compression middleware could gzip a text body from
`/videoplayback` (an upstream error page); the engine sends it as it came. Bun's
`sousvide_proxy_bytes_total` warnings at 80 % and 100 % of the budget are printed by whichever process
counted the bytes.

## The database (feature `migrations`)

`src/db/` is the engine's one handle on the app's SQLite file (`SOUSVIDE_DATABASE_PATH`), shared by
every feature: a single writer connection and a pool of read-only ones (four kept idle), every call
on tokio's blocking pool. Its module documentation shows how to read, write and run a transaction.
Connections get the PRAGMAs of `src/server/db/index.ts`: `busy_timeout` 5000 on all; `journal_mode =
WAL`, `synchronous = NORMAL` and `foreign_keys = ON` on the writer; `query_only` on the readers. A
connection that saw an error, or was left inside a transaction, is closed instead of going back to
the pool.

**Migrations.** With `migrations` (on by default) the engine applies `SOUSVIDE_MIGRATIONS_PATH`
before it spawns Bun, and Bun's `db/index.ts` skips drizzle's `migrate()` (`engineOwns('migrations')`)
but still opens the file with its PRAGMAs. The migrator reproduces drizzle-orm 1.0.0-rc.6's
`bun-sqlite` migrator exactly, so a database migrated by either is up to date for the other and a
partly migrated one continues with either:

- the `<YYYYMMDDHHMMSS>_<name>/migration.sql` folders, in name order; a `meta/_journal.json` (the old
  drizzle-kit layout) is refused with drizzle's message;
- the file split on `--> statement-breakpoint`, each piece run as Bun runs it: its first statement
  only (a piece with more is warned about, a piece with none fails, both as in Bun);
- `__drizzle_migrations` created with drizzle's exact SQL, one row per migration: `hash` = SHA-256 of
  the text, `created_at` = the folder's timestamp as `Date.UTC` milliseconds, `name` = the folder,
  `applied_at` = `toISOString()`; a migration is applied when its name has a row;
- everything pending in one transaction with foreign keys off, then `PRAGMA foreign_key_check` must
  be empty, then foreign keys on.

Differences, on purpose: the transaction is `BEGIN IMMEDIATE` (drizzle's is `BEGIN`) and reads the
applied rows inside it; a `__drizzle_migrations` from before drizzle 1.0 (no `name` column) is
refused, so start the app once with `SOUSVIDE_ENGINE_FEATURES` without `migrations` to let drizzle
upgrade it. A failed migration stops the engine with exit 1 before Bun starts, as a failed
`migrate()` stopped Bun:

```
[engine] cannot migrate the database /data/sousvide.db: migration 20261201000000_x: statement 2 failed: …
```

`tests/sqlite.rs` runs the app's own `db/index.ts` under Bun (`tests/fixtures/migrate-ts.ts`) and the
engine's migrator on fresh and partly migrated databases, and compares `sqlite_master` (root pages
and SQL text included) and `__drizzle_migrations` exactly. It skips with a message where `bun` or the
app's `node_modules` are missing.

**`sousvide-admin`.** The app's CLI runs beside the engine (`podman exec … sousvide-admin`), not
under it, so it doesn't get the child's `SOUSVIDE_ENGINE_OWNS`. The image's wrapper asks the engine:
unless `SOUSVIDE_ENGINE=off`, it sets `SOUSVIDE_ENGINE_OWNS` from `sousvide-engine
--owned-features`, which prints the features this environment gives the engine (comma-separated, as
the child gets them) and exits; an environment the engine refuses stops the CLI with the same
message. When the engine owns `migrations`, the CLI never runs drizzle's migrator: it opens the file
read-only first (`src/server/db/migration-state.ts`) and goes on only when it exists and has every
migration of this version; otherwise it exits 1 and says to start the instance on this version first,
without creating or changing the file. That covers a CLI of a newer image run against a database a
running older instance still uses. Without the engine (`SOUSVIDE_ENGINE=off`, or `bun run admin`
in development) it migrates as before. `migration-state.spec.ts` runs the CLI each way.

**Two processes, one file.** Bun and the engine both keep connections open; WAL lets readers on
either side run while either writes. Writes take SQLite's one write lock in turn, and both sides wait
up to 5 s for it (`busy_timeout`). The engine's transactions are `BEGIN IMMEDIATE`: a deferred
transaction that read before the other process committed fails at once with `SQLITE_BUSY` when it
tries to write, and no timeout helps it (`tests/sqlite.rs` shows both). `tests/sqlite.rs` also has
Bun and the engine writing one file at once, plain statements and transactions, without a lost row
or a busy error.

**Checkpoints and shutdown.** When the engine owns the database it closes it last: Bun drains, closes
its connection without checkpointing (`[db] closing SQLite (the engine checkpoints the WAL)`) and
exits; then the engine runs `PRAGMA wal_checkpoint(TRUNCATE)` and closes its connections, and the WAL
file goes away with the last one. Without `migrations`, Bun migrates and checkpoints as before and the
engine only closes its readers.

**Metrics.** `sousvide_sqlite_bytes` and `sousvide_sqlite_wal_bytes` keep their names. When the
engine owns the database it reports them (also while Bun is restarting) and Bun's collector stands
down, so the merged `/metrics` has each sample once.

## Background jobs (features `jobs:<name>`)

`src/jobs/` runs the jobs the engine took over from Bun's runner (`src/server/jobs/runner.ts`):
`db-maintenance`, `session-sweep`, `cache-prune` and `feed-events-prune`. For each `jobs:<name>` it serves, the engine schedules the
job itself and Bun's `registerJob` stands down (`engineOwns('jobs:<name>')`), so a job runs in exactly
one process. Bun keeps every other job.

**The runner** keeps `runner.ts`'s rules: an interval with ±10% jitter counted from the end of the
previous run, a first delay that may be computed, one run of a job at a time, no retry before the next
interval, and a lease in `job_leases` before every run (`engine-jobs`, 10 minutes, a separate row
from Bun's `jobs` lease so neither waits on the other; it keeps two engines on one database from
running the same job at once, and a run renews it every 2 minutes while it runs, so a long backup
keeps it; a run that finds it taken by another owner counts as failed). A bench trigger whose client
hangs up leaves its run in the runner's hands: it keeps its gate and `stop` still waits for it. Every
SQLite call goes through the shared handle on the blocking pool.
A failed run (an error or a panic) counts in `failures` and `consecutiveFailures`. Jobs return their
errors instead of logging and swallowing them as the TS jobs did (audit 05), so
`sousvide_job_consecutive_failures` and the shipped alert see a backup that keeps failing.

**Metrics** keep `runner.ts`'s names and labels: `sousvide_job_runs_total`, `_failures_total`,
`_consecutive_failures`, `_last_duration_seconds` and `_running`, labelled `job`. The engine reports
the jobs it runs and Bun the rest, so the merged `/metrics` has each job once.

**`db-maintenance`** (daily; the first run a day after the newest backup on disk, at least a minute
after boot): `PRAGMA optimize=0x10002` (every table, since the engine's connection didn't run the
app's queries), the WAL checkpoint (`PASSIVE`, then `TRUNCATE` without waiting, so it never
holds the write lock against Bun while a reader is on the WAL), then the backup. A failed step doesn't skip the
next; the run fails if any failed. The backup (`src/jobs/backup.rs`) fixes what the audit found in
`backup.ts`:

| What                   | `backup.ts`                                                               | The engine                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The copy               | `VACUUM INTO` on Bun's only thread: requests wait for it                  | The online backup API on a blocking thread, one read transaction (WAL: Bun reads and writes meanwhile), into a private file                                                             |
| Compaction             | `VACUUM INTO` drops free pages                                            | The private copy is `VACUUM INTO` the staging file on the same thread, then deleted: as compact as Bun's, and the live database isn't read or locked meanwhile (M4.a)                   |
| A new backup directory | the umask's mode                                                          | `0700`, with missing parents; an existing one keeps its mode (audit 27)                                                                                                                 |
| The file               | staged as `sousvide-<time>.db.partial` (main's 3675fa4), the umask's mode | created `0600` as `.sousvide-<time>.db.partial` (the copy before compaction `….db.copy.partial`), renamed once verified (audit 27, 02)                                                  |
| Verification           | `integrity_check` on a read-only handle                                   | `integrity_check` read-write (audit 21), `foreign_key_check` empty (audit 04), migrations present (audit 03)                                                                            |
| A copy that fails      | deleted, nothing published or pruned, the run fails (3675fa4)             | the same, and the run's failure reaches the runner (audits 02, 05)                                                                                                                      |
| Retention              | any name ending in `sousvide-<time>.db`                                   | 7 newest + 4 newest Sundays among names that are exactly `sousvide-YYYY-MM-DDTHH-MM-SS.db` (audit 06)                                                                                   |
| Leftovers of a crash   | its own staging copies more than 6 hours old (by the name's time)         | its own staging files at once, and Bun's `sousvide-<time>.db.partial` more than 6 hours old, so moving the job from Bun to the engine leaves nothing behind; other names are left alone |
| Shutdown mid-copy      | —                                                                         | the copy stops between 4 MiB steps, compaction at its next progress check, and the staging files are removed                                                                            |

The backup is a single file in `journal_mode = DELETE`; restore it by copying it over the database
while the instance is stopped. `tests/jobs.rs` opens a published backup with the app's own
`db/index.ts` under Bun. Log line: `[jobs] backup: path=… integrity=true pruned=… bytes=… ms=…`.

**`session-sweep`** (daily) deletes what `sweepSessions` and `sweepApiTokens` delete, with the same
SQL comparisons (`tests/fixtures/session-sweep.json` comes from the TS functions); refresh tokens go
with their session through the foreign key. It logs `[jobs] session-sweep: ms=… count=…
sessions=… apiTokens=…` when it removed anything (the TS line read `removed N expired or revoked
sessions`).

**The bench trigger.** With `SOUSVIDE_BENCH=1`, `POST /api/bench/jobs/<name>` for a job the engine
runs is answered by the engine: the middleware's CSRF check, a signed-in user (through the media
routes' identity resolver, so it needs the `proxy` feature), then the run and the same JSON stats
(`runs`, `failures`, `consecutiveFailures`, `running`, `lastStartedAt`, `lastDurationMs`,
`lastError`), `no-store`. Anything else (another job, an anonymous visitor, a failed CSRF check, an
identity only Bun can settle) goes to Bun, which answers as before. A new job plugs into the same
dispatch: an arm in `jobs::job` and a `jobs:<name>` feature.

**Shutdown.** On SIGTERM the runner stops scheduling at once and tells running jobs; it waits up to
10 s for them alongside the request drain, releases its lease when they finished, and the database is
closed after that.

### The prune jobs (`jobs:cache-prune`, `jobs:feed-events-prune`)

Daily, scheduled by the runner above, and reachable through the bench trigger like the others.

- **`cache-prune`** (`cache_prune.rs`, the app's `features/library/server/prune-cache.ts`). It deletes
  `video_details` older than 7 days, `comment_lists` older than 14 days with their items, the
  comments no list references, and the videos and channel rows of channels nobody subscribes to that
  haven't been refreshed for 30 days, with the same guards: playlists, feedback, hidden videos and
  channels, feed events, non-zero ratings. It logs the app's two lines (`[jobs] cache-prune:
  video_details=… comment_lists=… comments=… videos=… channels=…` and `… count=… requests=0 ms=…`) and
  reports `sousvide_cache_pruned_rows_total{table}`.
- **`feed-events-prune`** (`feed_events_prune.rs`, the app's `features/feed/server/prune-events.ts`).
  It deletes `feed_events` shown more than 30 days ago, and logs `[jobs] feed-events-prune: removed
  N old feed events`. A failure is returned to the runner, which counts it; the app's job caught it
  and logged the same line.

`tests/prune_jobs.rs` runs the app's own jobs (`tests/fixtures/prune-ts.ts`, under Bun) on one copy of a
seeded database and the engine's on another, and compares every table and count.

**Staying out of Bun's way.** In the app, `cache-prune` blocks the event loop for as long as each
channel takes, and holds the write lock while it rechecks each video. On the benchmark database
(audit 22) every request that overlaps it waits ~700 ms, the whole job. The engine's port runs every
query on the blocking pool, and:

- It decides which videos may go on a reader, without the lock. It then rechecks each batch under
  the lock with one query (`PRUNABLE_VIDEOS`): an index probe per video for `playlist_videos` and
  `video_ratings`, and one scan per batch of the tables with no index starting with the video id
  (`feed_feedback`, `hidden_videos`, `feed_events`), where the app's form skip-scans `feed_events`
  once per video. A reference added between the two checks still keeps its video.
- Writes are `BEGIN IMMEDIATE` transactions sized to hold the lock for about 20 ms; the batch size
  adapts to what the last batch cost per video.
- **The `videoId` indexes (M4.a).** Deleting a video makes SQLite check or cascade to every table
  whose foreign key points at `videos`. `playlist_videos`, `video_ratings` and
  `feed_recommendations` had no index starting with `videoId` (their keys start with the playlist
  or the user), so each deleted video cost a full scan of all three: 25–28 ms a video on the
  benchmark database with 200 recommendations per user added, 12.6–13.7 s for a batch of 497. The
  `video_id_indexes` migration adds `playlist_videos_video_id`, `video_ratings_video_id` and
  `feed_recommendations_video_id`: the same batch takes 1.9–2.4 ms, and the lookups by video
  (`PRUNABLE_VIDEOS`, the app's `videoPrunable` and its "on any playlist" check) become index
  searches. Writes pay one more index entry a row: adding 100 videos to a playlist 0.26 → 0.41–0.44
  ms, replacing a user's 200-row recommendation pool 0.61–0.68 → 1.14–1.39 ms; updates that keep the
  video (the history heartbeat, a move) don't touch the new indexes. In the maintenance bench
  (`bench/results/m4a-*.md`, back to back) `cache-prune` takes 1335–2472 → 94–129 ms in the engine
  and 736–1032 → 17–74 ms in the app, where the request overlapping it waited 728–747 ms and now
  16–56 ms.
- Between two transactions the job leaves the lock free for as long as the last one held it, and at
  least 10 ms. Short transactions alone aren't enough: a writer that finds the lock taken polls with
  growing sleeps (SQLite's busy handler: 1, 2, 5 … 100 ms). A job that takes the lock again right
  after each commit keeps such a writer out for the whole run: 576 ms behind holds of at most 72 ms,
  before this rule.

`examples/prune_latency.rs` measures this against a copy of the benchmark's seeded database with
3 idle channels × 100 videos (the maintenance scenario's setup). Two readers load history pages and
a writer saves a position every 2 ms, on connections of their own, as Bun would
(`bench/results/m2c-prune-latency.md`):

|                                 | engine (3 runs) | app's job, separate process (3 runs) |
| ------------------------------- | --------------- | ------------------------------------ |
| job                             | 1354–1374 ms    | 788–792 ms                           |
| longest write-lock hold         | 20.8–20.9 ms    | the whole job                        |
| writer, max wait during the job | 27 ms           | 795–806 ms                           |
| readers, max during the job     | 0.4–14 ms       | 0.3–0.5 ms                           |

In the app, the job also stalls every request on Bun's event loop: 700–737 ms for the requests
overlapping it (`bench/results/m2c-ts.json`, `m2c-ts-immediate.json`). The engine's job takes longer
because it leaves the lock free half the time, which costs nothing anyone waits for.

## The API routes (features `api:<area>`)

M3 moves the JSON APIs that only read and write SQLite into the engine, one area at a time, each
behind its own `api:<area>` feature. Bun's route files stay as they are: Bun answers whatever the
engine hands it, so turning an area off (`SOUSVIDE_ENGINE_FEATURES` without it) gives the route back
to Bun at the next boot. The code is in `src/api/`; `src/api/mod.rs` documents the flow.

| Feature              | Routes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api:hidden`         | `GET /api/hidden`, `PUT`/`DELETE /api/hidden/{videos,channels}/<id>`, `DELETE /api/hidden/videos`, `GET /api/feed/feedback`, `PUT`/`DELETE /api/feed/feedback/{videos,channels}/<id>`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `api:subscriptions`  | `GET /api/subscriptions`, `DELETE /api/subscriptions/<channelId>`, `POST /api/feed/click`; `PUT /api/subscriptions/<channelId>` is checked (CSRF, identity, the id) and handed to Bun, which needs YouTube for it                                                                                                                                                                                                                                                                                                                                                                             |
| `api:library`        | `GET`/`POST /api/playlists`, `GET`/`PATCH`/`DELETE /api/playlists/<id>`, `DELETE /api/playlists/<id>/videos`, `PUT`/`PATCH`/`DELETE /api/playlists/<id>/videos/<videoId>`, `PATCH /api/watch/<id>`. To Bun: a copy of a YouTube playlist (`POST` with `source`), a YouTube playlist (`GET` of an id that is no library playlist), and a write that fetches the video first (no row, or a stub)                                                                                                                                                                                                |
| `api:account`        | `GET`/`PATCH`/`DELETE /api/account`, `PUT /api/account/password`, `PATCH /api/account/preferences`, `GET`/`PUT`/`DELETE /api/account/avatar`, `GET /api/account/tokens`, `DELETE /api/account/tokens/<id>`, `POST /api/auth/register`, `POST /api/auth/refresh`, `GET`/`POST /api/auth/sessions`, `DELETE /api/auth/sessions/<id>`, `GET /api/instance`                                                                                                                                                                                                                                       |
| `api:imports`        | `POST /api/imports/{subscriptions,playlists,history,file,takeout,auto}`, `POST /api/imports/preview`, `GET`/`DELETE /api/imports/status` (see `src/api/areas/imports/mod.rs`)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `api:invidious-auth` | With `SOUSVIDE_ENABLE_INVIDIOUS_API=on`: `GET /api/v1/auth/feed`, `GET`/`DELETE /api/v1/auth/history`, `POST`/`DELETE /api/v1/auth/history/<id>`, `GET`/`POST /api/v1/auth/notifications`, `GET`/`POST /api/v1/auth/playlists`, `GET`/`PATCH`/`DELETE /api/v1/auth/playlists/<plid>`, `POST /api/v1/auth/playlists/<plid>/videos`, `DELETE /api/v1/auth/playlists/<plid>/videos/<indexId>`, `GET /api/v1/auth/subscriptions`, `DELETE /api/v1/auth/subscriptions/<ucid>`. To Bun: `POST /api/v1/auth/subscriptions/<ucid>` (YouTube), adding a video with no row or a stub, Basic credentials |

### A request

The route table matches the method and the exact path; anything else (another method, `HEAD`,
`OPTIONS`, a trailing slash, a `%` in the path) goes to Bun untouched. A matched request runs the
middleware's steps in `middleware.ts`'s order, and every step the engine can't decide as Bun would
hands the request to Bun:

1. A cross-site navigation with `?next=` (`foreignPairCodeRedirect`): Bun.
2. **CSRF** (`checkCsrf`, with `invidiousCsrfExempt` and `bearerCsrfExempt`): the 403
   `{"error":{"code":"CSRF",…}}`, answered without the security headers, as Bun answers it.
3. **Identity** (`initializeIdentity`): the access cookie, an `Authorization: Bearer` access token
   on a bearer path, or an Invidious API token on a compatibility path, read **fresh from SQLite on
   every request** (`Lookup::fresh`). Bun answers a revocation or a role change from memory the moment
   it commits; reading the rows each time gives the engine the same view without a cache to keep in
   step. A refresh cookie next to a missing or refused access cookie (Bun rotates and sets cookies),
   Basic credentials, the legacy `session` cookie, no auth secrets yet or an unreadable database:
   Bun.
4. **The anonymous gate** (`anonymousGate`): a private instance's 401 `UNAUTHENTICATED` with
   `WWW-Authenticate` and `no-store`, or the Invidious 403s, answered here. An anonymous request that
   would spend the public instance's anonymous page budget (`/api/watch/`, `/api/channels/`,
   `/api/playlists/`): Bun, which owns that budget.
5. **Access** (`route.authorized`): 401 `UNAUTHENTICATED` "Sign in to continue", 403 `FORBIDDEN`.
6. **The route's limit** (`RouteOptions.limit`), see below: 429 `RATE_LIMITED` with `Retry-After`.
7. **The handler**, with a `Call` (the parsed request, the user, the database, the URL signer). An
   `HttpError` is the app's JSON error envelope; a database error is the 500 `INTERNAL_ERROR`, logged
   as `[route] …`.
8. **Invalidations** the reply carries go to Bun (below) before the response leaves.
9. `no-store` for a `noStore` route (errors included), then the middleware's headers: the bearer
   challenge on a 401, the security headers, and gzip exactly as `compressResponse` decides (a JSON
   body has no `Content-Length` in Bun, so it is always compressed when the client accepts gzip).

Steps 1–8 run in a task of their own, which the connection awaits. A client that leaves (an HTTP/2
reset drops the request) can't stop a handler between its commit and its invalidations, or halfway
through a limit spend: the work finishes, and only the answer has no one to go to. A handler that
panics is the 500 `INTERNAL_ERROR`.

The request metrics count the engine's answers under the Astro route (`/api/hidden/videos/[id]`), as
the middleware does, so dashboards don't change when an area moves.

**JSON bodies.** `call.json_body(max)` reads a body as `parseJson` does: `new TextDecoder().decode`,
then `JSON.parse`'s grammar (`src/api/body.rs`), so a number past `f64` is `±Infinity` (the schemas
then say "received Infinity") and nesting of any depth parses without recursion (containers past 32
levels stand as empty ones; no schema looks that deep). The one thing it can't hold is a lone
surrogate escape (`"\ud800"`): it becomes U+FFFD, which is what bun:sqlite stores for it, so a
route that only checks body strings or writes them to a column answers as Bun does. Where Bun
would answer with the string or write it into JSON text, `JSON.stringify` writes the escape back;
`JsonBody::lone_surrogates` tells such a route to hand the request to Bun (the account routes, the
Invidious add-video error). `bench/contract/scripts/odd-json.ts` sends all three to every route that
reads a JSON body. The imports parse uploaded files with their own reader (`imports/json.rs`, full
depth and cancellable), with the same rules.

**Signed links.** Avatars and thumbnails in answers are signed as `auxUrl` signs them
(`src/api/urls.rs`, `auth/media_url.rs`). An answer with many (`GET /api/subscriptions` signs 300,
`GET /api/hidden` one per channel) signs them through `urls::Avatars`, which parses the origin, works
out the expiry and keys the HMAC once, and writes the URL of a path the URL parser keeps byte for
byte straight out; any other avatar takes the general path. Unit tests compare the two on a corpus.

### Rate limits: one owner per bucket

Bun's limiter is in memory; a bucket (`user:<id>:progress`) may be spent by several routes, some of
which move to the engine and some of which stay in Bun (`progress` is spent by `PATCH /api/watch/<id>`,
which reaches YouTube, and by two library routes). Two copies of a bucket would double its budget.
`src/api/limits.rs` lists every bucket an API route spends with every spender (`SPENDERS`):

- a bucket whose spenders are all areas the engine serves is **the engine's**: counted in the
  engine's own limiter (the port of `createRateLimiter`), and Bun never sees a request that spends it;
- every other bucket is **Bun's**: the engine asks Bun to spend it, so the one bucket in Bun's memory
  counts both processes. The ask is one line on Bun's limits socket (`SOUSVIDE_ENGINE_SOCKET`,
  `src/api/bun_socket.rs` and `packages/app/src/server/engine-socket.ts`): the secret opens a
  connection, then `{"checks":[[key, limit, group], …]}` → `ok`, the `Retry-After` seconds, or `bad`.
  `start.ts` serves it before Astro loads, so neither the `node:http` adapter nor the middleware runs
  for a spend, and the engine keeps idle connections and runs the exchange on the request's own task.
  Both module copies of `limits.ts` (the source the socket loads, Astro's bundle) take the one limiter
  from `globalThis`. Without the socket, the same body goes to `POST /api/engine/limits` (→
  `{"retryAfter": n | null}`). When Bun never took the checks (not listening, a connection refused,
  a write that failed), the engine forwards the request to Bun, which answers it with its own route.
  When the checks went out but no readable answer came back (the 2 s deadline, a connection lost
  after the write, a 5xx or a body it can't read), Bun may have spent them, so the request is
  neither sent again nor handed to Bun: it gets a 503 `UNAVAILABLE` with `Retry-After: 5`. A 4xx or
  the socket's `bad` means Bun refused the checks unread.

A client can choose to reach Bun's route before the engine spends anything: the legacy `session`
cookie, a refresh cookie without a valid access cookie and Basic credentials make the engine forward
at the identity step, and a `%`-encoded path or a trailing slash isn't matched by the engine's router
but is still routed by Astro. Bun then spends its copy of the bucket. A bucket whose routes a client
can reach that way must list `BUN`, or the client gets its budget twice (spend it in the engine,
then add `Cookie: session=x`): `refresh` and `progress` are Bun's for that reason, which leaves no
engine-owned bucket today. Owners change only at boot, and both processes' buckets reset on a
restart, as before.

**A request spent here, then handed to Bun, counts once.** A History write spends `progress` before
it looks at the video, as Bun's route spends it before its fetch, and a stub or an unknown video then
goes to Bun (as does a write whose row the prune job removed in between). `Call::forward` names the
keys spent for the request (route limit and handler spends alike) in a request extension, which the
proxy sends as `X-Sousvide-Spent: <key>,…` (each key percent-encoded). Bun reads it only next to the
secret (`engine.spentKeys`), and the middleware serves the request with those keys counted
(`countedOnce` in `limits.ts`): `rateLimit` skips each once. The front door drops a client's copy.
`bench/contract`'s History bursts alternate engine-answered and forwarded writes; without the skip
they run out at the 41st request instead of the 61st.

### Bun's caches

Bun keeps SQLite-derived state in memory. When the engine writes rows one of these derives from, it
names the entry in the reply (`Reply::invalidate`), and after the commit, before the response
leaves, posts `POST /api/engine/invalidate` (`{"events":[{"kind":…}]}`) to Bun on the loopback, with
the per-boot secret and `X-Sousvide-Probe`; Bun answers 204 (`src/server/engine-calls.ts`). Waiting
keeps read-your-writes: the client's next request, whichever process answers it, sees the change.

Some of these entries are security state (a revoked session, a revoked API token), so delivery is
not best effort (`src/api/delivery.rs`):

- The events go in bodies of at most 32 KiB, as many as it takes: Bun refuses a body over 64 KiB
  and applies none of it (a password change that signs 800 devices out is 72 KB of events).
- What Bun didn't take on the first attempt (unreachable, a timeout, a 5xx) is logged (`[engine]
  cannot tell the web process to drop its caches …`), and the response still goes out. One
  background task resends it with a backoff (250 ms doubling to 10 s) until Bun takes it or ten
  minutes, an access token's lifetime, have passed; giving up is an `[engine] error:` line. A body
  Bun refuses with a 4xx (it applies none of it) is resent one event at a time, so one event it
  doesn't take can't hold back the rest. Every kind Bun is sent again is idempotent (a set or a
  delete); the two that ask Bun to act (`warm-feeds`, `cancel-warming`) are never resent.
- `sousvide_engine_invalidations_undelivered_total{outcome}` counts the events that missed the first
  attempt: `retrying`, then `recovered` or `abandoned`.

| Bun's state (file)                                                      | TTL                 | Derived from                                 | Event (`kind`)                                                          |
| ----------------------------------------------------------------------- | ------------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `userCache` (`server/auth/user-cache.ts`)                               | 5 min               | `users` (role, preferences, …)               | `user` {userId}                                                         |
| Revoked sessions (`server/auth/tokens.ts`, loaded at boot)              | until tokens expire | `sessions.revokedAt`                         | `session-revoked` {sessionId, revokedAt}                                |
| `tokenCache` (`server/auth/invidious/token-cache.ts`)                   | 5 min               | `api_tokens`                                 | `api-token` {hash}, `api-tokens-of-user` {userId}                       |
| `basicAuth` (`server/auth/invidious/basic-cache.ts`)                    | 5 min               | `users.passwordHash`                         | `basic-auth-of-user` {userId}                                           |
| Approved pairings (`server/auth/pairings.ts`)                           | minutes             | (in memory only; dropped on password change) | `pairings-of-user` {userId}                                             |
| Subscription pools (`features/feed/server/feed.ts`)                     | until rebuilt       | `subscriptions`, `videos`                    | `subscription-pool` {userId}                                            |
| Recommendation pools (`feed.ts`, memory part)                           | 1 h                 | ratings, history, preferences                | `recommendation-pool` {userId} (the engine writes `builtAt = 0` itself) |
| `cached()` entries (`server/cache.ts`), e.g. `feed:live-count:<userId>` | per entry           | various                                      | `cached` {key}                                                          |

Not invalidated, as in Bun today: the feed signals and the live count in `cached()` age out on their
own TTLs (10 min, 60 s) even after Bun's own writes; the AiSList set, `video:info` and Invidious
popular come from YouTube, not from user writes. The hidden ids and feed feedback are read per
request, so `api:hidden` sends no event. A new kind is one variant in `src/api/invalidate.rs` and one
case in `engine-calls.ts`.

`api:subscriptions` sends no event either: Bun's own unsubscribe and click handlers drop nothing, the
feed pools key themselves by the subscription list they read on every request (their signature), and
the click's signals (`feed:skipped-channels:<userId>`, `feed:source-ctr:<userId>`) age out on their
TTLs as after Bun's writes.

Two kinds ask Bun to act rather than forget (`api:imports`): `warm-feeds` {userId, since} runs the
feed warm-up after an import that saved subscriptions (it fetches from YouTube, so it stays in Bun),
and `cancel-warming` {userId} stops it (`DELETE /api/imports/status`). Bun answers `warm-feeds`
with the warm-up's NDJSON events instead of 204, which the engine relays to the client after the
import's own `result` line (`Reply::stream`). `since` is when the engine's import started: a cancel
Bun holds from before then is dropped, as `clearPendingCancel` does at the start of a Bun import.

**The other direction.** The engine keeps no cache an API route reads: identity is read fresh (see
above), and handlers read SQLite. The media and image routes keep their two-second identity cache
(Known gaps).

### Adding an area

1. **Handlers:** `src/api/areas/<area>.rs` with `pub fn routes() -> Vec<Route>`, one `Route::new(method,
   "/api/…/{id}", "<Astro route>", handler)` per TS export, with `.user()`/`.admin()`, `.no_store()`
   and `.limit(RouteLimit::new(…))` as the TS route's options say. A handler is
   `async fn(Call) -> Result<Reply, HttpError>`: `call.user()?`, `call.param("id")` through
   `api::params` (`video_id_param`, `channel_id_param`, `playlist_id_param`, `query_int`, …, with the
   app's codes and messages), `call.json_body(max)` (below), then `call.read`, `call.write` or
   `call.transaction` with drizzle's SQL copied from the query log (`BEGIN IMMEDIATE` where the app's
   transaction is). Answer `Reply::json(&value)` (serde structs in the TS object's key order; `IsoDate`
   for a `Date`, `JsNumber` for a JS number), `Reply::no_content()`, or an `HttpError`. A limit the
   TS checks inside the handler (`checkLimits` rather than the route's `limit`) is
   `call.spend(RouteLimit::new(…)).await?`, which spends it wherever its bucket lives. A branch the
   engine doesn't port (one that calls YouTube, say) returns `Ok(call.forward())`: Bun answers the
   request as if the engine had never seen it, body included. Bun runs its own middleware again, so
   a forwarded request spends the route's limit a second time; keep such branches rare, or move the
   limit into the handler after the branch.
2. **Register** it: one line in `areas::AREAS`, and its `api:<area>` in `ENGINE_FEATURES`
   (`src/config.rs`). Bun needs no change unless something in Bun stands down for the area
   (`engineOwns('api:<area>')`).
3. **Limits:** add the area to its buckets' rows in `limits::SPENDERS` (a bucket a Bun route also
   spends must list `BUN`).
4. **Invalidation:** for every write, check the table above; add `.invalidate(…)` to the reply.
5. **Differential script:** `bench/contract/scripts/<area>.ts` (see `hidden.ts`), listed in
   `scripts/index.ts`: reads, writes,
   errors, auth and CSRF failures, limit hits (`repeat`), a Bun-served read of what the engine wrote,
   and `contract(schema)` on Invidious routes. Run `bun bench/contract/run.ts --area <area>` until it
   reports 0 mismatches in every profile (a script that sets `profiles: ['invite']` runs on an
   invite-only instance instead, see `bench/contract/lib/script.ts`).
6. **Bench:** a read and a write case in `bench/lib/areas/<area>.ts`, listed in `bench/lib/api-areas.ts`
   (the `api-areas` scenario).
7. **Unit tests** for the SQL against an in-memory schema, as `areas/hidden.rs` does. The pipeline
   itself (limits in Bun, invalidation, forwarding, CSRF) is covered by `tests/api.rs`, which mounts
   test routes with `Api::with_routes` against a fake Bun.

Shared files an area appends to and otherwise leaves alone: `src/config.rs` (`ENGINE_FEATURES`),
`src/api/areas/mod.rs` (`AREAS`), `src/api/limits.rs` (`SPENDERS` rows), `src/api/invalidate.rs` and
`packages/app/src/server/engine-calls.ts` (a new kind), `bench/lib/api-areas.ts` (its cases),
`bench/contract/scripts/index.ts` and this section's feature table. The rest of `src/api/` and
`bench/contract/` is the foundation: change it in its own commit, with every area's script rerun.

### `api:account`

The account, its sessions and the app sign-in (`src/api/areas/account/`, whose module docs list
every branch). What it shares with Bun:

- **Passwords.** argon2id with Bun's exact PHC string (`$argon2id$v=19$m=65536,t=2,p=1$…`, 32-byte
  salts from the OS, a constant-time check), so either process verifies the other's hashes. The
  work runs off the async threads behind a queue like `server/password-work.ts`:
  `SOUSVIDE_PASSWORD_CONCURRENCY` at once (default 2), 32 waiting, then the 503 `SERVER_BUSY`. The
  queue is per process, as Bun's is, so with both answering password routes the peak is twice one
  process's (2 × 2 × 64 MiB by default). An unknown user is checked against a dummy hash, so it
  costs the same as a wrong password. Another hash format (bcrypt) goes to Bun.
- **Limits.** `refresh`, `register`, `invitation` and the sign-in buckets are Bun's, spent on Bun's
  limits socket (`refresh` because a client can take `POST /api/auth/refresh` to Bun's
  route unspent, with the legacy cookie or a `%`-encoded path). The sign-in backoff (per username and
  address, `server/signin-backoff.ts`) stays in Bun's memory too: after checking a password the
  engine reports `POST /api/engine/signin-attempt` (`{"username", "ip", "outcome": "ok" | "failed" |
  "busy"}` → `{"retryAfter": n | null}`), and Bun reserves, settles and logs the failure line
  fail2ban reads in one step.
- **Invite-only registration.** On an instance with `SOUSVIDE_REGISTRATION=invite`, a registration
  spends `register`, then the invitation gate's `invitation` (per address, shared with Bun's
  `/signup` gate), `invitation48` (per IPv6 /48) and, for a six-letter code, the instance's
  short-code budget, all Bun's; the invite is checked and redeemed in the account's transaction. A
  link or non-ASCII input goes to Bun (`parseInvitation`'s URL rules). The contract harness's
  `invite` profile runs it (`bench/contract/scripts/account/invite.ts`).
- **Caches.** Every identity, session, token, role or preference write sends its events before the
  response: `user`, `session-revoked`, `api-token`, `api-tokens-of-user`, `basic-auth-of-user`,
  `pairings-of-user`, `recommendation-pool`.
- **One transaction per change.** A password change writes the hash and revokes every other session
  family and every API token in one transaction; an account deletion revokes its sessions and
  deletes its rows in one. Either all of it is committed or none (Bun's own routes make these
  writes one after another). `bench/contract/scripts/account.ts` checks that Bun
  refuses a revoked session, a deleted account and a revoked API token at once, and reads a changed
  preference.
- **To Bun, before anything is spent or written:** a body that isn't JSON (Bun's 400), one with a
  lone surrogate escape (the routes write body strings into JSON text and answer with them, see
  "JSON bodies") and one arktype could judge differently; non-ASCII names, passwords, display names or emails (Unicode rules); a
  registration with an email and any Gravatar import (network); AVIF avatars; stored preferences
  that aren't a JSON object; missing auth secrets.

Where it differs from Bun:

- The engine checks the password before it asks the backoff whether the pair is locked, so a locked
  pair still costs an argon2 run (the answer is the same 429).
- Avatars are decoded and encoded by the `image` crate and libwebp, not sharp: the same sizes (256
  and 64 px, WebP quality 82, EXIF orientation applied) but other bytes, so another etag for the
  same upload. A damaged image either decoder might still read is a 200 in one and a 400 in the
  other.
- `src/api/areas/account/common-passwords.txt` is a copy of the app's list, so the engine builds
  from `engine/` alone; a unit test fails when they differ.

### `api:invidious-auth`

The Invidious API's signed-in routes (`src/api/areas/invidious_auth/`, whose module docs list every
branch). They exist only with `SOUSVIDE_ENABLE_INVIDIOUS_API=on`, in Bun and in the engine; the
commands under them are `api:library`'s and `api:subscriptions`'s, as Bun's routes share
`library.ts` and `server/user.ts`.

- **Upstream's envelope.** Errors are `{"error": message}` with Invidious's
  `application/json; charset=utf-8`; every answer, 204s included, carries
  `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`. The checks run in
  `invidiousAuthRoute`'s order: a user (403 `Request must be authenticated`), the API token's
  scopes against `METHOD:path` below `/api/v1/auth/` (`scopeIncludesScope`, 403 `Invalid scope`; a
  cookie session covers everything), then the handler. A stored scope without `:` makes the TS
  throw, so it is the 500 `Internal server error` here too.
- **Credentials.** An API token by `Authorization: Bearer` or the `SID` cookie, or the session
  cookie, all read fresh from SQLite. Basic credentials go to Bun (its password check and cache).
- **Limits.** `POST history/<id>` spends `progress` (Bun's bucket, on its limits socket) after the
  scope check and before anything else, as the TS route does, while it reads the History head and
  the video row. A watch Bun takes (a stub or an unknown video) is handed over after the spend with
  `X-Sousvide-Spent`, so Bun's route counts it once. `api:library`'s History writes do the same.
- **Caches.** A write to Liked's videos writes `builtAt = 0` in its transaction and sends
  `recommendation-pool`, as `likedPlaylistChanged` does; nothing else these routes write is cached.
- **To Bun:** subscribing (`subscribeToChannel` asks YouTube for the channel; the engine answers the
  403s and the 400 for a bad id first), adding a video the database doesn't have or has as a stub
  (checked before the write and again inside its `BEGIN IMMEDIATE` transaction), an invalid video
  id with a lone surrogate (the error echoes it), `OPTIONS` and `HEAD`.
- **Not ported:** `GET /api/v1/stats` (a constant document) and `GET /api/v1/popular` (Bun's
  15-minute `cached()` of the AiSList and YouTube) stay Bun's.

Where it differs from Bun:

- A known video is added without Bun's best-effort `getVideoInfo` refresh, as in `api:library`.
- The 500 for a malformed stored scope logs `[invidious] a token scope without a path` instead of
  Bun's stack trace.

### `api:imports`

The import uploads, preview and status (`src/api/areas/imports/`, whose module docs walk through
the job, the gate and the warm-up hand-off). Every parser answers as Bun's does, which
`bench/imports/differential.ts` checks input by input. Where it differs from Bun, on purpose:

- **An uploaded `NewPipe` database is read with bounds** (`upload_db.rs`). Bun opens it read-only
  and collects every row its queries return (`features/import/server/formats/newpipe.ts:56`), so a
  20 KB file whose `subscriptions` is a recursive view makes 100,000 rows, or rows without end. The
  engine opens it `immutable` and `query_only` (no attached databases, the defensive flag on, the
  schema untrusted) and refuses anything but real tables for the five it reads: a view, a virtual
  table or a generated column fails. SQLite stops after 5·10⁸ instructions (a 30 MB database of
  920,000 rows takes 7.3·10⁶) or once the import is cancelled; a value or row past 1 MiB, more
  than 1,000,000 rows or 256 MiB of text over all the queries fail too, and so do playlists that
  come to more than 1,000,000 videos (rows sharing a `uid` each take all its streams). Each
  refusal is Bun's error for a database it can't read (`Invalid or unsupported NewPipe database
  export`), and a WAL database, which Bun's read-only open can't read, is refused alike.
- **The Takeout CSVs keep only the cells a record is read for** (`csv.rs`). Bun builds every cell
  of every row before it checks the header's width (`features/import/server/csv.ts:12` and `:81`):
  5 MB of commas under a 3-column header took 134 MB. The engine fails a header past 64 columns as
  it reads it and never stores a cell past the header's width; the records are the same.
- **`subscriptions` and `playlists` imports wait for one of four turns** to parse and save their
  buffered multipart body. Bun has no bound; the answer is the same, only later under load.
- **A large JSON export stops parsing once the client leaves**, as the other parsers do.
- **A cancel stops the save** (`DELETE /api/imports/status`) between two 200-row transactions; Bun's
  save always ends and the cancel only stops its warm-up. The result says so: `added` and
  `existing` count the rows the save reached, and it ends with `"cancelled": true` and `unsaved`,
  the rows never written (each section of a file import carries its own `unsaved`). The history
  is still re-ranked, and no `warm-feeds` is sent.

## Supervision and shutdown

- **Start.** With `migrations`, the engine first migrates the database (above). It then binds its
  listeners, checks that the child's port is free (a child left behind
  by a killed engine would hold it with another secret), spawns the child in its own process group with
  stdout and stderr inherited (its logs pass through unchanged), and polls `/healthz` every 100 ms
  until the child answers at all.
- **Boot failure.** A child that exits before it ever answered (bad configuration, missing build)
  stops the engine with the child's exit code, as `bun src/start.ts` alone would have exited.
- **Restart.** A child that exits later is restarted after 0.5 s, doubling to 30 s; the backoff starts
  over after a child that stayed up a minute.
- **Hung child.** Once the child has answered, a watchdog sends `GET /healthz` (as an engine probe,
  left out of the child's request metrics) every `SOUSVIDE_WEB_LIVENESS_INTERVAL_MS` on a new
  connection of its own, so the check never waits for a pooled connection behind proxied requests. Any
  answer within `SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS` counts, a 503 for a database that is down included:
  the child is responsive, and the health routes report the rest. After
  `SOUSVIDE_WEB_LIVENESS_FAILURES` misses in a row the engine marks the child down (requests get 503),
  sends it SIGTERM, which a stuck event loop never handles, then SIGKILL after the timeout again, and
  goes through the restart and backoff above. With the defaults that takes 30–45 s without a single
  answer: Bun answers the probe between other requests, so a slow page or a burst of traffic doesn't
  trip it, and the watchdog doesn't run while a child is still starting.
- **SIGTERM or SIGINT.** The engine stops accepting, lets its open connections finish (at most 10 s,
  the child's own drain budget) while the child still serves them, then sends the child SIGTERM and
  waits up to 15 s for its drain and database close before killing it. Once the child is gone it
  checkpoints and closes the database when it owns it. It exits 0 when the child exited cleanly. A second signal cuts the engine's drain short; a third kills the child.
- **Orphans.** The child runs in its own process group so a terminal's Ctrl-C reaches only the
  engine. If the engine is killed outright, `src/start.ts` notices it was orphaned and stops itself
  the usual way within a second.

## Logs

The engine's lines follow the app's format: one line per event, a `[tag]` and a message (`[engine]`
here, as the app has `[lifecycle]`, `[db]`, `[proxy]`, `[auth]` and so on), no timestamp of its own
(Docker and journald add one). As `invariant.log` and `invariant.warn`/`.error` do in the app,
information (listening, ready, stopped) goes to stdout and problems (restarts, failed checks, a child
that did not answer) to stderr. The child's stdout and stderr are the engine's own, so every line the
app prints passes through unchanged, and the greps in `skills/sousvide-operate` (`[auth]`, `[proxy]`,
`[limit]`, …) find what they found before. Neither the app nor the engine writes an access log; request
counts and latencies are in `/metrics`. A boot and a clean stop look like this:

```
[engine] database is up to date (11 migrations)
[engine] listening on http://0.0.0.0:7676 (web process on 127.0.0.1:7677)
[engine] web process ready on 127.0.0.1:7677 after 812 ms
[engine] SIGTERM received — draining requests, then stopping the web process
[lifecycle] SIGTERM received — draining requests and stopping jobs
[db] closing SQLite (the engine checkpoints the WAL)
[engine] web process exited with code 0
[engine] checkpointing WAL and closing SQLite
```

A boot that applies migrations says `[engine] migrated the database: applied 2 (…), 9 already
applied` instead of the first line.

`grep '\[engine\]'` shows the front door's own story: restarts (`the web process exited with code
…; restarting in … ms`), the watchdog (`liveness check 1/3 failed: …`, `the web process stopped
answering …; stopping it`) and requests the child dropped (`the web process did not answer …`).

## Pass-through cost

M0 measured +0.09–0.16 ms p50 per page behind the engine (`bench/results/m0-engine.md`). M1.c tried
to cut it (`bench/results/m1c-*.md`, run on ports 18500+ with `BENCH_PORT_BASE=18500`):

- **A Unix socket to the child: rejected.** `src/start.ts` served the adapter's handler on a socket
  in a private 0700 directory, with the peer reported as loopback. Behind Bun's `node:http` it made
  pages 2–3× slower than loopback TCP (`pages/watch` p50 2.17 → 5.78 ms, CPU per request 2.4 →
  6.7 ms, `bench/results/m1c-engine-unix.md` against `m1c-engine-tcp.md`), even with 256 KiB socket
  buffers on the engine's end (macOS defaults to 8 KiB for local sockets). Against a plain Bun echo
  server the socket wins by ~25 µs for 200-byte bodies and loses for 20 KB pages unless the client
  raises its socket buffers. It would also have needed an override of the socket's `remoteAddress`,
  which the adapter reads for `Astro.clientAddress`. The hop stays on TCP. (M4.b's limits socket is
  another matter: `Bun.listen` with a line per spend, no `node:http` and no page bodies.)
- **Less work per forwarded request: not kept.** Keeping the in-flight gauge in an atomic (instead of
  two trips through the registry's lock per request) and building the child's URI from parts
  (instead of formatting and parsing it) left p50 unchanged in an A/B against the M0 engine and CPU
  per request 0–4% lower, inside run-to-run noise (`bench/results/m1c-ab-new-b.md`).
- **Where the time goes.** The engine still adds +0.13–0.18 ms p50 per page against `m0-ts.json`
  (+9% at load 3). That is the hop itself: hyper's pooled client hands each request to a connection
  task and back, and Bun parses a second HTTP/1.1 request. The way to win it back is for the engine
  to answer routes itself (M1.a and M1.b), not to shave the hop.

## Docker

The image builds the engine in a `rust:1.100.1-alpine` stage (a static musl binary, built natively
for each platform of a multi-arch build; `build-base`, `cmake` and `perl` are there for aws-lc-sys),
installs `tini`, and runs `tini -- sousvide-start`, a wrapper that runs `sousvide-engine`, or
`bun run src/start.ts` when `SOUSVIDE_ENGINE=off`. The engine's dependencies build in a layer of
their own, tini comes first and the engine binary last, so a source change rebuilds only its layer.
The `HEALTHCHECK` is unchanged: it reaches the engine on the public port.

Size: the arm64 image is 499 MB against 494 MB for the same Dockerfile at `origin/main` (`f5cc552`);
the difference is the engine (4.9 MB, static) and tini (68 KB).

### Building and checking it locally

Docker or Podman. With Podman on macOS, give the machine room first (the Rust release build with
LTO wants a few GB), and build in Docker format, or Podman drops the `HEALTHCHECK`:

```sh
podman machine stop && podman machine set --cpus 4 --memory 6144 && podman machine start
podman build --format docker \
  --build-arg BUN_VERSION=$(jq -r '.packageManager|sub("^bun@";"")' package.json) \
  -t sousvide:rust-dev .

podman volume create sousvide-data
podman run -d --name sousvide -p 7676:7676 -v sousvide-data:/data sousvide:rust-dev
podman healthcheck run sousvide && podman inspect --format '{{.State.Health.Status}}' sousvide
podman exec sousvide ps -o pid,ppid,args   # tini (1) → sousvide-engine → bun src/start.ts
podman exec sousvide sousvide-admin promote <username>
podman stop -t 30 sousvide && podman inspect --format '{{.State.ExitCode}}' sousvide   # 0
podman logs sousvide                       # [engine] … SIGTERM received, [lifecycle], [db], exited 0

podman run -d --name sousvide-plain -p 7676:7676 -v sousvide-data:/data -e SOUSVIDE_ENGINE=off \
  sousvide:rust-dev                          # tini (1) → bun run src/start.ts, no engine
```

What M1.c checked this way (2026-12-11, arm64): the health check reports healthy; a sign-up
through the engine answers 303 to `/welcome` with the `at` and `rt` cookies; `sousvide-admin`
works; `llms.txt` links follow the client's `Host`; `podman stop` takes under a second, exits 0, and
the log shows the order below; `SOUSVIDE_ENGINE=off` runs Bun alone on the same volume and stops
with exit 0; and a Bun process frozen with `kill -STOP` is killed and replaced by the watchdog
(interval and timeout 1 s, 2 failures) within 6 s.

### Shutdown under tini

tini (PID 1) forwards `docker stop`'s SIGTERM to the engine, its only child, which:

1. stops accepting and drains its open connections (at most 10 s) while Bun still serves them;
2. sends Bun SIGTERM; Bun stops its jobs, drains its own requests (at most 10 s), closes SQLite, and
   exits 0;
3. checkpoints the WAL and closes SQLite, last;
4. exits 0 itself (1 if Bun didn't exit cleanly), and tini exits with that code.

```
[engine] SIGTERM received — draining requests, then stopping the web process
[lifecycle] SIGTERM received — draining requests and stopping jobs
[db] closing SQLite (the engine checkpoints the WAL)
[engine] web process exited with code 0
[engine] checkpointing WAL and closing SQLite
```

## Known gaps

- Fixed in M1.c: share metadata and `llms.txt` named the child's internal `localhost:7677` without
  `SOUSVIDE_PUBLIC_ORIGIN`; they now use the host and scheme the engine forwards (`clientUrl` in
  `src/server/public-url.ts`). A public instance should still set `SOUSVIDE_PUBLIC_ORIGIN`: without
  it the links follow whatever `Host` the client sent, as the CSRF origin already does.
- Fixed in M1.c: a child that hangs without exiting is restarted by the watchdog.
- Fixed in M1.c: the e2e teardown deleted the test databases before the servers stopped
  (`SQLITE_IOERR_VNODE` behind the engine).
- Fixed in M1.c: the image was missing `src/server/upstream-override.ts` and didn't start.
- Certificates are read once at boot, as before; renewing one needs a restart.
- Most of Bun's `db.transaction(...)` calls are deferred (`BEGIN`). Once the engine writes the
  database too (M2.b's jobs, M3's APIs), one that reads, then writes after an engine commit, fails with
  `SQLITE_BUSY` instead of waiting. The ones that read before they write should pass
  `{ behavior: 'immediate' }`, as the auth code already does (M2.c converts them). M2.b's jobs write
  rarely: the lease and the daily sweep, optimize and checkpoint.
- The bench trigger for an engine job needs the `proxy` feature (its identity resolver). A request
  whose identity only Bun can settle (an expired access cookie next to a refresh cookie) goes to Bun,
  which answers 404 for a job it no longer runs; the harness signs in again every 8 minutes, so it
  doesn't meet this.
- `PRAGMA optimize` runs on the engine's writer with `0x10002` (all tables) rather than on Bun's
  connection; Bun's own connection still never runs `optimize` itself.

- Fixed in M2.c: Bun's `db.transaction(...)` calls were deferred (`BEGIN`); one that read, then wrote
  after an engine commit, failed with `SQLITE_BUSY_SNAPSHOT` instead of waiting. Every one now passes
  `{ behavior: 'immediate' }`. `src/server/db/transactions.spec.ts` reproduces the failure with a
  second process, and scans the source so a new transaction can't leave the option out.
- Two request paths check that a video exists, then insert a row that references it in a separate
  statement: `updateViewerState` (`PATCH /api/watch/<id>`) and `addVideo` (adding to a playlist). If
  `cache-prune` deletes that video in between, the insert fails its foreign key and the request
  answers 500. The video must be prunable (an unsubscribed channel idle for 30 days, no references),
  and the window is between two synchronous statements, once a day. The silent form already existed
  with the app's own job: during the `await` for YouTube, the video is deleted and the request answers 404. Moving the check into the write's transaction would close both.
- With `jobs:*` on (the default), nothing runs `cache-prune` or `feed-events-prune` until M2.b's
  runner schedules them (`src/jobs/mod.rs` is a placeholder).
- Fixed in M4.a: `sousvide-admin` (the app's CLI) ran drizzle's `migrate()` itself. Behind the
  engine it now checks the schema read-only and refuses a database that isn't this version's (see
  "The database").
- Image transforms keep the first frame of an animated source and don't convert ICC profiles;
  YouTube thumbnails have neither.
- A revoked session or a changed role reaches the image routes up to 2 seconds late (the session
  cache), where the app sees it on the next request.
- Image fetches use a private HTTP client (`src/images/fetch.rs`, `reqwest`) until the shared upstream
  client lands; swapping it is one `ImageUpstream` implementation.
- Docker's default stop timeout is 10 s. The engine drains its own requests for up to 10 s and the
  child its own for up to 10 s more, so a stop during long requests can end in SIGKILL (exit 137),
  as it could for the app alone. Give the container `stop_grace_period: 30s` (Compose) or
  `--stop-timeout 30` if that matters; an idle instance stops in about a second.
- The musl binary uses musl's allocator, which is slower than glibc's under many threads. It
  doesn't show at M0/M1.c's load, but media throughput in M1.a may want mimalloc on musl.
