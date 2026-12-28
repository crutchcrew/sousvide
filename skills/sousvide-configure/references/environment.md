# Environment variables

Source of truth: `packages/app/src/server/config.ts` (the ArkType schema). This file lists every
variable that schema reads, plus the few set by the Dockerfile and `compose.yaml`. If a variable is
not here, sousvide does not read it. Version-matched prose lives at
`/docs/reference/environment-variables`.

Rules that apply to all of them:

- Empty values count as unset (except `SOUSVIDE_SPONSORBLOCK_URL`, `SOUSVIDE_DEARROW_URL` and `SOUSVIDE_DEARROW_THUMBNAIL_URL`, where empty turns the feature off).
- Invalid configuration stops startup when `NODE_ENV=production` (the image sets it) and logs
  `Invalid configuration:` with each variable and the reason. Outside production it logs a warning
  and falls back to the default for each invalid variable.
- Restart (Compose: `docker compose up -d`) after changing any variable.
- Relative paths resolve from the process's working directory.
- Secrets: `SOUSVIDE_AUTH_SECRETS`, `SOUSVIDE_METRICS_TOKEN`. Never print them.

## Storage and runtime

| Variable                     | Type / allowed values         | Default                                                          | Meaning                                                                                                    |
| ---------------------------- | ----------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | non-empty path, no NUL        | `sousvide.db`; image `/data/sousvide.db`                         | SQLite file. Its `-wal` and `-shm` files sit beside it.                                                    |
| `SOUSVIDE_MIGRATIONS_PATH`   | non-empty path, no NUL        | `src/db/migrations`; image `/app/packages/app/src/db/migrations` | Directory of migration files. Change only when relocating the bundled files.                               |
| `SOUSVIDE_DATA_DIR`          | string (path)                 | directory of `SOUSVIDE_DATABASE_PATH`                            | Application data, including the generated `auth-secret` signing key. Must be writable.                     |
| `SOUSVIDE_BACKUP_DIR`        | string (path)                 | `<directory of SOUSVIDE_DATABASE_PATH>/backups`                  | Where the daily database backup job writes copies. They exclude the signing key.                           |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | string (path)                 | `<SOUSVIDE_DATA_DIR>/image-cache`                                | Where transformed thumbnails are cached on disk. Survives restarts; safe to delete.                        |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | positive integer              | `536870912` (512 MiB)                                            | Size limit of the thumbnail cache in bytes; least recently used entries go first.                          |
| `SOUSVIDE_HOST`              | address                       | unset; image `0.0.0.0`                                           | Address to listen on. The image listens on every interface.                                                |
| `SOUSVIDE_PORT`              | integer 1-65535               | unset in config; server and image listen on `7676`               | Listening port. Update port mappings and health checks when changed.                                       |
| `NODE_ENV`                   | `production` or anything else | unset; image `production`                                        | `production` makes invalid configuration fatal and gates `/metrics` access (see `SOUSVIDE_METRICS_TOKEN`). |

## Access and authentication

| Variable                        | Type / allowed values                     | Default    | Meaning                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ACCESS`               | `public` or `private`                     | `private`  | `private` requires sign-in for browsing and playback; `public` permits anonymous browsing and playback (personal data still needs sign-in).                                          |
| `SOUSVIDE_REGISTRATION`         | `open`, `invite` or `closed`              | `invite`   | Who can create accounts after the first. The first account on an empty instance can always register and becomes admin.                                                               |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `on` or `off`                             | `off`      | Opt-in Invidious-compatible API (`/api/v1/*` and media routes) for Yattee, FreeTube and Materialious. Off answers JSON 404.                                                          |
| `SOUSVIDE_AUTH_SECRETS`         | comma-separated strings, each >= 32 chars | empty list | Signing secrets: the first signs, all verify. Empty generates and persists `SOUSVIDE_DATA_DIR/auth-secret`. Use for managed secrets and rotation.                                    |
| `SOUSVIDE_PUBLIC_DOCS`          | `true` or `false`                         | `false`    | Who can read the bundled docs at `/docs`, its Markdown pages, `search.json` and `/llms.txt`: admins only when `false`; everyone, even signed out on a private instance, when `true`. |

## Public URL, proxies and HTTPS

| Variable                           | Type / allowed values                                      | Default    | Meaning                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | URL                                                        | unset      | Exact browser-facing origin (scheme, host, non-default port; no path or trailing slash). Required behind a reverse proxy; form posts are checked against it. An `https:` value also turns on HTTPS mode (Secure `__Host-` cookies, HSTS). |
| `SOUSVIDE_ENABLE_BONJOUR`          | `on`, `off`                                                | `off`      | Advertises the instance over IPv4 mDNS when started with `bun run start` or the image. With `on`, set a LAN-reachable HTTP(S) `SOUSVIDE_PUBLIC_ORIGIN`. The normalized `origin=` TXT entry must fit in 255 bytes.                         |
| `SOUSVIDE_BONJOUR_NAME`            | 1–63 UTF-8 bytes                                           | `sousvide` | Display name sent to the LAN. Dots and control characters are rejected even when Bonjour is off.                                                                                                                                          |
| `SOUSVIDE_TRUST_PROXY`             | comma-separated IPv4/IPv6 addresses or CIDRs (no zone ids) | empty list | Connecting peers allowed to supply `X-Forwarded-For`. Set to the proxy only; empty behind a proxy puts all visitors in one rate-limit bucket.                                                                                             |
| `SOUSVIDE_TLS_CERT_PATH`           | non-empty path, no NUL                                     | unset      | PEM certificate chain for built-in HTTPS. Must be set together with `SOUSVIDE_TLS_KEY_PATH`; both are read at startup.                                                                                                                    |
| `SOUSVIDE_TLS_KEY_PATH`            | non-empty path, no NUL                                     | unset      | PEM private key for built-in HTTPS. Set together with `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                           |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | integer 1-65535                                            | unset      | Extra plain-HTTP listener answering 308 redirects to `SOUSVIDE_PUBLIC_ORIGIN`. Requires built-in TLS, an `https:` `SOUSVIDE_PUBLIC_ORIGIN` and a value different from `SOUSVIDE_PORT`.                                                    |
| `SOUSVIDE_HSTS`                    | `on` or `off`                                              | `on`       | Send Strict-Transport-Security in HTTPS mode. Set `off` when the proxy already sends it.                                                                                                                                                  |
| `SOUSVIDE_HSTS_MAX_AGE`            | integer >= 0 (seconds)                                     | `31536000` | HSTS lifetime (one year).                                                                                                                                                                                                                 |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `true` or `false`                                          | `false`    | Adds `includeSubDomains`. Only when every subdomain uses HTTPS.                                                                                                                                                                           |

## Limits and monitoring

| Variable                        | Type / allowed values | Default                | Meaning                                                                                                                           |
| ------------------------------- | --------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | integer > 0 (bytes)   | `53687091200` (50 GiB) | Relayed video bytes per user (per IP when signed out) per UTC day. Counters are in memory and reset on restart.                   |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | integer > 0           | `2`                    | Password hashes and checks running at once (64 MiB each); extra sign-ins wait, past 32 waiting they get a 503 with `Retry-After`. |
| `SOUSVIDE_METRICS_TOKEN`        | string, >= 32 chars   | unset                  | Bearer token for `/metrics` and detailed `/readyz`. Unset: `/metrics` is 404 in production and loopback-only elsewhere.           |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | URL                   | unset                  | When a canary check changes status, the hourly canary POSTs a JSON report (`check`, `reason`, `at`, `sample`) here.               |

## YouTube outbound proxy

| Variable                            | Type / allowed values                     | Default | Meaning                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ----------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | absolute `http://` URL, no credentials    | unset   | HTTP proxy with CONNECT, such as `http://proxy:3128`. Every Google and YouTube request leaves through it; SponsorBlock, Return YouTube Dislike and the AiSList download stay direct.                                                                                               |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | absolute `http(s)://` URL, no credentials | unset   | POSTed for a new address on a YouTube bot check, or on a refused search when nobody opened or played a video for 15 minutes, then the failed request is retried once. Needs `SOUSVIDE_YOUTUBE_PROXY`. At least 60 s apart, at most three per 30 minutes, one of them for searches. |

A server on a cloud address that gets YouTube's bot check can use this. The proxy must send all
traffic from one address, because Google video URLs only work from the address that asked for them.
A mistake in either variable stops startup in every mode; sousvide never falls back to a direct
connection.

`compose.yaml` has a commented-out `warp` service, a Cloudflare WARP sidecar that Docker builds from
sousvide's repository: uncomment it with its `depends_on` and volume, and set the two variables to
`http://warp:1080` and `http://warp:1081/rotate` in `.env`. The operator accepts
[Cloudflare's terms](https://www.cloudflare.com/application/terms/) by setting `WARP_ACCEPT_TOS=yes`.
It needs outbound UDP. If the build cannot find `git`, install it on the Docker host.

## SponsorBlock

| Variable                    | Type / allowed values                                        | Default                    | Meaning                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `http(s)` URL without query or fragment, or empty to disable | `https://sponsor.ajay.app` | Base URL of the SponsorBlock server the instance queries for segments. Empty turns the feature off: no requests, and no player setting. |

## DeArrow

| Variable                         | Type / allowed values                                        | Default                          | Meaning                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DEARROW_URL`           | `http(s)` URL without query or fragment, or empty to disable | `https://sponsor.ajay.app`       | Base URL of the DeArrow server for voted titles and thumbnails. Empty turns lookups off. The watch page and video cards show the titles. |
| `SOUSVIDE_DEARROW_THUMBNAIL_URL` | `http(s)` URL without query or fragment, or empty to disable | `https://dearrow-thumb.ajay.app` | Base URL of the DeArrow thumbnail server. Empty hides the thumbnails setting. No page shows them yet.                                    |

## YouTube dislikes

| Variable                                 | Type / allowed values                   | Default                                       | Meaning                                                                                                                                            |
| ---------------------------------------- | --------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true` or `false`                       | `true`                                        | `false` turns dislike counts off: no requests to the dislike source, and no Show dislikes setting.                                                 |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | `http(s)` URL without query or fragment | Unset (`https://returnyoutubedislikeapi.com`) | Base URL of a server answering `/votes?videoId=` in the Return YouTube Dislike format, such as a proxy. Unset uses the Return YouTube Dislike API. |

## AiSList filter

| Variable                  | Type / allowed values | Default                                                                                        | Meaning                                                                                                                                                                                                                                   |
| ------------------------- | --------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on` or `off`         | `on`                                                                                           | Off: no download of the AiSList and no filtering of recommendations. On: channels on the list stay out of the feed, up next and popular, unless a user switches it off for themselves in Settings → Recommendations.                      |
| `SOUSVIDE_AISLIST_URL`    | URL                   | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | CSV with the header `handle,channelId` that the instance downloads daily. Point it at your own copy to curate the list. If the download fails while the instance has no list yet, it seeds itself from the copy bundled with the release. |

## Outside the config schema

| Variable            | Where it is read                                                       | Default                         | Meaning                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_HOST`     | server adapter and start wrapper; Dockerfile environment line          | image `0.0.0.0`                 | Bind address. Use `SOUSVIDE_HOST=127.0.0.1` for a source install that should accept only local connections.                                                                        |
| `SOUSVIDE_VERSION`  | `compose.yaml` substitution only                                       | none (Compose refuses to start) | Release version without the `v` prefix. Lives in the Compose `.env`, never reaches the container.                                                                                  |
| `SOUSVIDE_BIND_IP`  | `compose.yaml` substitution only                                       | `127.0.0.1`                     | Host address the published port binds to. Set to a LAN IP for LAN access.                                                                                                          |
| `WARP_ACCEPT_TOS`   | `compose.yaml` substitution; the commented-out `warp` service reads it | none (Compose refuses to start) | `yes` accepts Cloudflare's terms for the WARP sidecar. The operator sets it; nothing else does.                                                                                    |
| `SOUSVIDE_WARP_REF` | `compose.yaml` substitution only, in the commented-out `warp` service  | `main`                          | Branch or tag of sousvide's repository that the WARP sidecar is built from. Set to a release tag to build that release's sidecar.                                                  |
| `WARP_EXIT`         | `compose.yaml` substitution; the commented-out `warp` service reads it | `ipv6`                          | `ipv6` or `ipv4`: the WARP address YouTube sees. YouTube refuses the IPv4 ones much more often. Needs a DNS resolver that answers with IPv6 addresses, else the sidecar uses IPv4. |

A variable in the Compose `.env` file reaches the container only if the service's `environment:` lists it.
The shipped `compose.yaml` passes `SOUSVIDE_PUBLIC_ORIGIN`, `SOUSVIDE_ACCESS`, `SOUSVIDE_REGISTRATION`, `SOUSVIDE_TRUST_PROXY`, `SOUSVIDE_YOUTUBE_PROXY` and
`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL`;
add any other variable to the `environment:` block yourself.

## Cross-variable rules (startup validation)

- `SOUSVIDE_TLS_CERT_PATH` and `SOUSVIDE_TLS_KEY_PATH`: both or neither.
- `SOUSVIDE_HTTP_REDIRECT_PORT`: needs the TLS pair, an `https:` `SOUSVIDE_PUBLIC_ORIGIN`, and must differ from `SOUSVIDE_PORT`
  (default `7676`).
- HTTPS mode (HSTS, `Secure` cookies) is on when the app serves TLS or `SOUSVIDE_PUBLIC_ORIGIN` starts with `https:`.
