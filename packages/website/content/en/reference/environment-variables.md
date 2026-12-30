---
title: Environment variables
description: Every variable the server reads, with defaults and when to change it.
---

Set environment variables on the server process, then restart it. Source installations can use
`packages/app/.env`; containers need variables in the Compose service's `environment` or Docker's
`--env` options. The root Compose `.env` supplies substitutions for
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml); adding a variable there does not pass it into the container
unless the service references it.

The tables below cover every variable read by
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts). Defaults are for source installations unless
an image override is shown. Empty values count as unset. Invalid configuration stops production
startup; outside production it logs a warning and falls back to defaults for invalid variables.
Paths are relative to the process's working directory unless absolute.

## Storage and runtime

| Variable                     | Default                                                           | Purpose and when to change it                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`; image: `/data/sousvide.db`                         | SQLite file. Change to put the database on persistent storage. Keep its WAL and SHM files alongside it.                                                                                                                                                                                                                    |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`; image: `/app/packages/app/src/db/migrations` | Migration directory. Change only when moving the bundled migration files.                                                                                                                                                                                                                                                  |
| `SOUSVIDE_DATA_DIR`          | Directory containing `SOUSVIDE_DATABASE_PATH` (`.` by default)    | Application data, including the generated `auth-secret`. Change to relocate that data; create a writable directory first.                                                                                                                                                                                                  |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                    | Database copies run about every 24 hours (±10% jitter) while the server runs; the first runs one minute after start if no backup exists, or when the newest is 24 hours old. They exclude the signing key; back up `SOUSVIDE_DATA_DIR` separately. Change for separate backup storage; independent of `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                 | Where transformed thumbnails are cached on disk, so each one is fetched and re-encoded once. It survives restarts; safe to delete. Change to put the cache on separate storage; create a writable directory first.                                                                                                         |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 MiB)                                             | Size limit of that cache in bytes, a positive integer. The least recently used thumbnails are removed first. Raise it for large libraries; lower it on small disks.                                                                                                                                                        |
| `SOUSVIDE_HOST`              | Unset; image: `0.0.0.0`                                           | Address to listen on. The image listens on every interface; from source the server listens on `localhost` unless this is set.                                                                                                                                                                                              |
| `SOUSVIDE_PORT`              | Unset in config; server and image: `7676`                         | Listening port, integer 1–65535. Change for another local port; update port mappings and health checks too.                                                                                                                                                                                                                |
| `NODE_ENV`                   | Unset; image: `production`                                        | `production` makes invalid configuration fatal. Set for production source runs; it also controls metrics access.                                                                                                                                                                                                           |

The image binds `0.0.0.0`; set `SOUSVIDE_HOST=127.0.0.1` for a source server that should accept
only local connections.

## Access and authentication

| Variable                        | Default    | Purpose and when to change it                                                                                                                                                                                                                                                    |
| ------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ACCESS`               | `private`  | `private` requires sign-in; `public` permits anonymous browsing and playback. Change only when you intend to serve anonymous users.                                                                                                                                              |
| `SOUSVIDE_REGISTRATION`         | `invite`   | `open`, `invite` or `closed`. Choose who may create accounts after the first admin.                                                                                                                                                                                              |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`      | Opt-in (`on`/`off`): serves the Invidious-compatible `/api/v1/*` API for Yattee, FreeTube and Materialious. Off returns JSON 404. Signed media routes work either way. See [Invidious-compatible API](#invidious-compatible-api).                                                |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`    | `true` serves `/docs`, `/llms.txt` and `/llms-full.txt` to everyone, including signed-out visitors on a private instance. Otherwise only admins can read them.                                                                                                                   |
| `SOUSVIDE_AUTH_SECRETS`         | Empty list | Comma-separated signing secrets, each at least 32 characters. Unset generates and persists `SOUSVIDE_DATA_DIR/auth-secret`. Set for managed secrets or rotation: the first signs, all verify. Preserve the existing secret when rotating if existing tokens should remain valid. |

See [access and accounts](../configure/access.md) for first-account setup, invites and recovery commands, and [endpoints](endpoints.md#docs) for who can read the documentation. Keep
signing secrets private; database backups exclude `SOUSVIDE_DATA_DIR/auth-secret`, so back up both the
database and the full data directory.

## Public URL, proxies and HTTPS

| Variable                           | Default    | Purpose and when to change it                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Unset      | Exact browser-facing URL, including scheme and non-default port. Required behind a reverse proxy because form posts are checked against it. Also the origin of the absolute links in `/llms.txt`, `/llms-full.txt` and the Markdown pages under `/docs`, so set it whenever the instance is reached under another name. Use an origin without a path or trailing slash. |
| `SOUSVIDE_TRUST_PROXY`             | Empty list | Comma-separated proxy IPs or CIDRs, IPv4 or IPv6. Only listed connecting peers may supply trusted `X-Forwarded-For` addresses for limits. Set to your proxy's address; avoid trusting unrelated clients.                                                                                                                                                                |
| `SOUSVIDE_TLS_CERT_PATH`           | Unset      | PEM certificate chain for built-in HTTPS. Set with `SOUSVIDE_TLS_KEY_PATH` only when the app terminates TLS. Both files must be readable at startup; restart after renewals.                                                                                                                                                                                            |
| `SOUSVIDE_TLS_KEY_PATH`            | Unset      | PEM private key for built-in HTTPS. Set together with `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                         |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Unset      | Optional plain-HTTP listener returning 308 redirects to `SOUSVIDE_PUBLIC_ORIGIN`. Requires built-in TLS, an `https:` public origin, and a port different from `SOUSVIDE_PORT`; range 1–65535.                                                                                                                                                                           |
| `SOUSVIDE_HSTS`                    | `on`       | Sends Strict-Transport-Security on HTTPS (built-in TLS or an HTTPS public origin). Set `off` if your proxy already sends it.                                                                                                                                                                                                                                            |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000` | HSTS lifetime in seconds, one year by default; nonnegative. Change to adjust how long browsers require HTTPS.                                                                                                                                                                                                                                                           |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`    | Set `true` to add `includeSubDomains` only when every subdomain uses HTTPS.                                                                                                                                                                                                                                                                                             |

See [reverse proxies and HTTPS](../install/reverse-proxy.md) for complete deployment examples.

## Local network announcement (Bonjour)

| Variable                  | Default    | Purpose and when to change it                                                                                                                                                       |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`      | Advertises the instance over IPv4 mDNS. Set to `on` only with an HTTP(S) `SOUSVIDE_PUBLIC_ORIGIN` reachable from the LAN. The normalized `origin=` TXT entry must fit in 255 bytes. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide` | Name advertised to the LAN, 1–63 UTF-8 bytes. Dots and control characters are rejected even when Bonjour is off.                                                                    |

## Limits and monitoring

| Variable                        | Default                | Purpose and when to change it                                                                                                                                                                                                                                                    |
| ------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 GiB) | Positive integer: relayed video bytes per user, or per IP when signed out, per UTC day. Change to fit your bandwidth budget. Counters reset on restart.                                                                                                                          |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Positive integer: password hashes and checks (sign-in, sign-up, password change) run at once. Each takes about 64 MiB, so sign-in bursts cannot exhaust memory; extra attempts wait, and past 32 waiting they get a 503 with `Retry-After`. Raise it on hosts with spare memory. |
| `SOUSVIDE_METRICS_TOKEN`        | Unset                  | At least 32 characters. Enables bearer-token access to `/metrics` and detailed `/readyz` checks. Required for production metrics; unset means 404 in production and loopback-only access outside production.                                                                     |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Unset                  | Optional URL. When a canary check changes status, the hourly canary POSTs a JSON report (`check`, `reason`, `at`, `sample`) to it.                                                                                                                                               |

See [rate and size limits](../operate/limits.md), [monitoring](../operate/monitoring.md), [backups](../operate/backups.md) and [upgrades](../operate/upgrades.md).

## YouTube outbound proxy

| Variable                            | Default | Purpose and when to change it                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Unset   | Absolute `http://` URL of an HTTP proxy that supports CONNECT, without credentials, for example `http://proxy:3128`. Every request to Google and YouTube hosts leaves through it. SponsorBlock, Return YouTube Dislike and the AiSList download stay direct. Unset connects directly.                                                                         |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Unset   | Absolute `http://` or `https://` URL, without credentials, that sousvide POSTs to for a new address when YouTube shows a bot check, or refuses a search when nobody has opened or played a video for 15 minutes. Needs `SOUSVIDE_YOUTUBE_PROXY`. At least 60 seconds apart, at most three in 30 minutes. Set it only for a proxy that can change its address. |

Most installations need neither. A mistake in either stops sousvide at startup, outside production
too: it does not fall back to a direct connection. See
[running on a cloud address](../troubleshooting/connectivity.md#running-on-a-cloud-address) for what
the proxy has to do and what rotation does.

## SponsorBlock

| Variable                    | Default                    | Purpose and when to change it                                                                                                                                                                                                                   |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | Base URL of the SponsorBlock server that supplies segments. Point it at your own mirror, or set it to an empty value to turn the feature off: the instance then makes no request, and the SponsorBlock section disappears from player settings. |

The server looks segments up; browsers never contact SponsorBlock. Only the first four hex
characters of the video ID's SHA-256 leave the server, with no user data, and nothing is sent back.
SponsorBlock's data is licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/),
which player settings credit.

## DeArrow

| Variable                         | Default                          | Purpose and when to change it                                                                                                                                                                                                                                                     |
| -------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DEARROW_URL`           | `https://sponsor.ajay.app`       | Base URL of the DeArrow server that supplies the titles and thumbnails its users voted for. Point it at your own mirror, or set it to an empty value to turn lookups off. The watch page and video cards show the voted titles. The server sends only hash prefixes of video IDs. |
| `SOUSVIDE_DEARROW_THUMBNAIL_URL` | `https://dearrow-thumb.ajay.app` | Base URL of the DeArrow server that renders the voted thumbnails. An empty value hides the DeArrow thumbnails setting. No page shows these thumbnails yet, so the instance makes no request either way.                                                                           |

## YouTube dislikes

| Variable                                 | Default                                       | Purpose and when to change it                                                                                                                                                                                     |
| ---------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                        | `true` or `false`. Set `false` to turn dislike counts off: the instance then never contacts the dislike source, and the Show dislikes setting disappears from account settings.                                   |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Unset (`https://returnyoutubedislikeapi.com`) | Base URL of a server that answers `/votes?videoId=` in the Return YouTube Dislike format, such as a caching proxy you run. Unset uses the Return YouTube Dislike API. An `http(s)` URL without query or fragment. |

The server looks counts up; browsers never contact the dislike source. Only the video ID leaves the
server, with no user data. The counts are estimates from
[Return YouTube Dislike](https://returnyoutubedislike.com), and the dislike button still works as a
rating without them.

## AiSList filter

| Variable                  | Default                                                                                        | Purpose and when to change it                                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` or `off`. Off keeps the instance from downloading the list and from filtering recommendations. On, each user can switch the filter off for themselves in Settings → Recommendations.                                                   |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL of the channel list, a CSV with the header `handle,channelId`. Point it at your own copy to curate the list yourself. If the download fails while the instance has no list yet, it seeds itself from the copy bundled with the release. |

[AiSList](https://github.com/Override92/AiSList) is a community list of YouTube channels confirmed to
publish AI-generated content. The filter keeps those channels out of recommendations only: the home
feed, related videos, `GET /api/v1/popular` and `GET /api/v1/trending`, and the `related` part of
`GET /api/watch/:id` and `recommendedVideos` of `GET /api/v1/videos/:id`. Your subscriptions,
search results, channel pages and direct video links are never affected. Signed-in users can turn the
filter off for themselves with **Hide AI-generated channels** in Settings → Recommendations; requests
without a signed-in user follow the instance setting.

The instance downloads the list about once a day. The list in the repository is refreshed daily by a
pull request. It is licensed
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): non-commercial
use only, so operators of commercial services set `SOUSVIDE_ENABLE_AISLIST=off`.

## Invidious-compatible API

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` serves `/api/v1/*` and the unsigned DASH manifest Invidious clients expect. The signed
media routes (`/videoplayback`, `/vi`, `/ggpht`, `/sb`, signed manifests) are served whatever the flag says,
because the native API uses them. Endpoints
are in the [API reference](api.md#invidious-compatible-api); client setup is in
[connect apps](../use/apps.md).

- **Bandwidth.** Video, HLS/DASH, captions and images are relayed through this instance for every
  client. Plan for that traffic; public mode permits anonymous playback within the existing proxy budgets.
- **Signing in.** Clients can use `/login`, Basic authentication, or an API token authorized at
  `/authorize_token`. Changing your password signs out connected apps.
- **Token revocation.** Manage and revoke tokens under Settings → Security → Connected apps. Tokens
  expire after 180 idle days; a consent request may set an absolute expiry with `expire` (seconds from
  authorization).
- **Private-mode limits.** Yattee must use Basic authentication, or run against a public
  instance. Materialious sends credentials only on `auth/*` and has no Basic support, so its read
  endpoints fail on private instances.
