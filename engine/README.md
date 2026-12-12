# sousvide-engine

The Rust front door for sousvide (experimental, see [PLAN.md](PLAN.md)). It is the only public
listener: it terminates TLS, runs the Bun/Astro server (`bun src/start.ts`) as a supervised child on a
loopback port, and forwards every request it doesn't answer itself to that child. Today it answers
`/metrics`, `/healthz`, `/readyz` and the image routes ([below](#image-routes)) and forwards everything
else.

```
client ──HTTP(S)──▶ sousvide-engine :7676 ──HTTP/1.1──▶ bun src/start.ts 127.0.0.1:7677
                    (TLS, redirect, HSTS,                (unchanged app: pages, API,
                     metrics, health)                     media, jobs, database)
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
engine as it stops the app.

### The engine's own

| Variable                   | Default                  | Meaning                                                                        |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------------ |
| `SOUSVIDE_WEB_PORT`        | `7677`                   | Loopback port of the Bun child; must differ from the public and redirect ports |
| `SOUSVIDE_WEB_DIR`         | found as described above | Directory the child runs in (`/app/packages/app` in the image)                 |
| `SOUSVIDE_WEB_COMMAND`     | `bun src/start.ts`       | Another child command, run as `/bin/sh -c 'exec <command>'` (tests)            |
| `SOUSVIDE_ENGINE`          | on                       | Image only: `off` runs `bun run src/start.ts` without the engine               |
| `SOUSVIDE_ENGINE_FEATURES` | every feature            | Comma list of the features the engine serves (`proxy`, `images`), or `none`    |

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

## Trust model

- **One proxy hop, authenticated.** The child listens on loopback only. Every request the engine
  forwards carries `X-Sousvide-Engine: <secret>`; the engine replaces whatever a client sent under that
  name, and under `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Sousvide-Probe`.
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
  never sent twice. Unlike the app alone, static assets and `/metrics` get it too.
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
session is revoked; cached for 2 seconds), come from `SOUSVIDE_DATABASE_PATH` through a small pool of
read-only connections (`SQLITE_OPEN_READ_ONLY`, `query_only`, 5-second busy timeout) on the blocking
pool. The engine never writes the database; WAL lets it read while Bun writes.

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

**Who the user is.** Identity is resolved with the M0.c resolver against a read-only SQLite
connection pool on `SOUSVIDE_DATABASE_PATH` (WAL mode, so Bun's writes never wait on it), with
lookups cached for 2 s; a cache miss runs on a blocking thread. A revoked session therefore stops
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

## Supervision and shutdown

- **Start.** The engine binds its listeners, checks that the child's port is free (a child left behind
  by a killed engine would hold it with another secret), spawns the child in its own process group with
  stdout and stderr inherited (its logs pass through unchanged), and polls `/healthz` every 100 ms
  until the child answers at all.
- **Boot failure.** A child that exits before it ever answered (bad configuration, missing build)
  stops the engine with the child's exit code, as `bun src/start.ts` alone would have exited.
- **Restart.** A child that exits later is restarted after 0.5 s, doubling to 30 s; the backoff starts
  over after a child that stayed up a minute.
- **SIGTERM or SIGINT.** The engine stops accepting, lets its open connections finish (at most 10 s,
  the child's own drain budget) while the child still serves them, then sends the child SIGTERM and
  waits up to 15 s for its drain and database close before killing it. It exits 0 when the child
  exited cleanly. A second signal cuts the engine's drain short; a third kills the child.
- **Orphans.** The child runs in its own process group so a terminal's Ctrl-C reaches only the
  engine. If the engine is killed outright, `src/start.ts` notices it was orphaned and stops itself
  the usual way within a second.

## Docker

The image builds the engine in a `rust:1.100.1-alpine` stage (a static musl binary, built natively
for each platform of a multi-arch build), installs `tini`, and runs `tini -- sousvide-start`, a
wrapper that runs `sousvide-engine`, or `bun run src/start.ts` when `SOUSVIDE_ENGINE=off`. The
`HEALTHCHECK` is unchanged: it reaches the engine on the public port.

## Known gaps

- Absolute URLs that the app builds from the request URL rather than `SOUSVIDE_PUBLIC_ORIGIN`
  (share metadata, `llms.txt`) name the child's internal `localhost:7677` behind the engine, where
  they named `localhost:7676` before; both are wrong for a public instance, which should set
  `SOUSVIDE_PUBLIC_ORIGIN`.
- The child's liveness is watched through its process, not its HTTP answers: a child that hangs
  without exiting isn't restarted.
- Certificates are read once at boot, as before; renewing one needs a restart.
- Image transforms keep the first frame of an animated source and don't convert ICC profiles;
  YouTube thumbnails have neither.
- A revoked session or a changed role reaches the image routes up to 2 seconds late (the session
  cache), where the app sees it on the next request.
- Image fetches use a private HTTP client (`src/images/fetch.rs`, `reqwest`) until the shared upstream
  client lands; swapping it is one `ImageUpstream` implementation.
