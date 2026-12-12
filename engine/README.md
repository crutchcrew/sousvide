# sousvide-engine

The Rust front door for sousvide (experimental, see [PLAN.md](PLAN.md)). It is the only public
listener: it terminates TLS, runs the Bun/Astro server (`bun src/start.ts`) as a supervised child on a
loopback port, and forwards every request it doesn't answer itself to that child. Today it answers
`/metrics`, `/healthz` and `/readyz` and forwards everything else.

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

### The engine's own

| Variable                            | Default                  | Meaning                                                                        |
| ----------------------------------- | ------------------------ | ------------------------------------------------------------------------------ |
| `SOUSVIDE_WEB_PORT`                 | `7677`                   | Loopback port of the Bun child; must differ from the public and redirect ports |
| `SOUSVIDE_WEB_DIR`                  | found as described above | Directory the child runs in (`/app/packages/app` in the image)                 |
| `SOUSVIDE_WEB_COMMAND`              | `bun src/start.ts`       | Another child command, run as `/bin/sh -c 'exec <command>'` (tests)            |
| `SOUSVIDE_WEB_LIVENESS_INTERVAL_MS` | `10000`                  | How often the watchdog checks the child once it answered; `0` turns it off     |
| `SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS`  | `5000`                   | How long a check waits for an answer, and a hung child for SIGTERM             |
| `SOUSVIDE_WEB_LIVENESS_FAILURES`    | `3`                      | Checks in a row without an answer that make the engine restart the child       |
| `SOUSVIDE_ENGINE`                   | on                       | Image only: `off` runs `bun run src/start.ts` without the engine               |

### What the child gets

The engine passes its environment on, with these changes:

- `HOST`/`SOUSVIDE_HOST` = `127.0.0.1`, `PORT`/`SOUSVIDE_PORT` = `SOUSVIDE_WEB_PORT`.
- No `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH`, `SOUSVIDE_HTTP_REDIRECT_PORT`,
  `SERVER_CERT_PATH` or `SERVER_KEY_PATH`: the engine owns TLS and the redirect.
- `SOUSVIDE_TRUST_PROXY=127.0.0.1,::1`: the engine is the only proxy the child needs to trust, and it
  has already resolved the client with the real list.
- `SOUSVIDE_ENGINE_SECRET`: 32 random bytes in hex, new on every boot.
- `SOUSVIDE_ENGINE_OWNS`: the features the engine has taken over (none yet); `engineOwns()` in
  `packages/app/src/server/engine.ts` reads it.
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

## Supervision and shutdown

- **Start.** The engine binds its listeners, checks that the child's port is free (a child left behind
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
  waits up to 15 s for its drain and database close before killing it. It exits 0 when the child
  exited cleanly. A second signal cuts the engine's drain short; a third kills the child.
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
[engine] listening on http://0.0.0.0:7676 (web process on 127.0.0.1:7677)
[engine] web process ready on 127.0.0.1:7677 after 812 ms
[engine] SIGTERM received — draining requests, then stopping the web process
[lifecycle] SIGTERM received — draining requests and stopping jobs
[db] checkpointing WAL and closing SQLite
[engine] web process exited with code 0
```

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
  which the adapter reads for `Astro.clientAddress`. The hop stays on TCP.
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
2. sends Bun SIGTERM; Bun stops its jobs, drains its own requests (at most 10 s), checkpoints the
   WAL and closes SQLite, and exits 0;
3. exits 0 itself (1 if Bun didn't exit cleanly), and tini exits with that code.

```
[engine] SIGTERM received — draining requests, then stopping the web process
[lifecycle] SIGTERM received — draining requests and stopping jobs
[db] checkpointing WAL and closing SQLite
[engine] web process exited with code 0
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
- Docker's default stop timeout is 10 s. The engine drains its own requests for up to 10 s and the
  child its own for up to 10 s more, so a stop during long requests can end in SIGKILL (exit 137),
  as it could for the app alone. Give the container `stop_grace_period: 30s` (Compose) or
  `--stop-timeout 30` if that matters; an idle instance stops in about a second.
- The musl binary uses musl's allocator, which is slower than glibc's under many threads. It
  doesn't show at M0/M1.c's load, but media throughput in M1.a may want mimalloc on musl.
