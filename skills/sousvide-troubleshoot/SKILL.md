---
name: sousvide-troubleshoot
description: Diagnoses a broken sousvide instance - videos that will not play or stall, YouTube blocking or challenging the server's IP, the IPv4 pin, reverse-proxy problems (403 cross-origin, wrong SOUSVIDE_PUBLIC_ORIGIN, shared rate limits, timeouts, 413), a container that will not start or stays unhealthy, and migration or invalid-configuration errors. Use when the user reports an error, a spinner, a 403/429/502/503, or that sousvide "does not work".
license: AGPL-3.0-only
compatibility: Needs shell access to the host running sousvide (docker compose, docker, or the source checkout) for logs and curl checks. Network access to fetch the docs is helpful.
metadata:
  project: sousvide
---

# Troubleshoot a sousvide instance

Work from evidence: ask for the symptom (exact message, URL, status code, which videos), then read
the logs and run the checks below before suggesting a change.

## Ground rules

- **Read-only first.** Logs, `curl`, `docker inspect` change nothing. Ask before restarting,
  recreating, changing configuration or touching the data directory, and back up before any step
  that could alter data (`sousvide-operate`).
- **Never print secrets**: not `auth-secret`, `SOUSVIDE_AUTH_SECRETS`, `SOUSVIDE_METRICS_TOKEN`, invite codes or
  temporary passwords. Redact them in env output (see `sousvide-configure`). Do not paste complete
  logs into chat or an issue: quote the relevant lines and strip other people's IPs and usernames.
- Do not invent settings: `sousvide-configure/references/environment.md` lists every variable.
- Playback depends on YouTube, which changes protocols every few months. If the checks below pass
  and playback still fails for many videos after an upgrade, it is probably upstream: say so, check
  the newest release notes, and suggest a GitHub issue (version, a video id, the log lines).

## Finding the docs

Fetch `<instance>/docs/<slug>.md` first (version-matched; admins, or anyone with
`SOUSVIDE_PUBLIC_DOCS=true`), else `https://sousvide.crutchcrew.org/docs/<slug>.md` or `https://sousvide.crutchcrew.org/llms.txt`. Slugs:
`/docs/troubleshooting/playback`, `/docs/troubleshooting/connectivity`,
`/docs/install/reverse-proxy`, `/docs/operate/monitoring`, `/docs/reference/endpoints`.

## Step 0: triage in one pass

```sh
curl -sS -m 10 -w '\n%{http_code}\n' http://localhost:7676/healthz     # liveness: "ok v<version>"
curl -sS -m 10 -w '\n%{http_code}\n' http://localhost:7676/readyz      # 503 = degraded subsystem
docker compose ps                                                      # state and health
docker compose logs --tail 100 sousvide
```

Then pick the branch:

| What the user sees                                            | Go to                  |
| ------------------------------------------------------------- | ---------------------- |
| Container exits, restarts, `unhealthy`, no page               | A. Won't start         |
| Page loads but sign-in, forms or imports fail (403, 413, 429) | B. Proxy and origin    |
| Pages load, one or all videos spin, stall or show an error    | C. Playback            |
| `/readyz` 503 or errors about upstream circuits               | C and D                |
| Works from home, fails on a VPS or datacenter host            | D. YouTube blocking    |
| Error mentioning migration, database, schema                  | E. Migrations and data |

## A. Container won't start or is unhealthy

1. `docker compose logs --tail 100 sousvide`. Look for the first error, not the last.
2. `Invalid configuration:` then lines like `SOUSVIDE_PUBLIC_ORIGIN: ...`: a variable failed validation (in
   production this is fatal). Fix the named variable using `sousvide-configure/references/environment.md`; common
   causes: `SOUSVIDE_AUTH_SECRETS` or `SOUSVIDE_METRICS_TOKEN` shorter than 32 characters, `SOUSVIDE_TRUST_PROXY` with a
   hostname instead of an IP/CIDR, `SOUSVIDE_TLS_CERT_PATH` without `SOUSVIDE_TLS_KEY_PATH`, `SOUSVIDE_HTTP_REDIRECT_PORT`
   equal to `SOUSVIDE_PORT` or without an `https:` `SOUSVIDE_PUBLIC_ORIGIN`, `SOUSVIDE_ACCESS` not `public|private`.
   Unreadable TLS files fail at boot with `cannot read "<path>"`.
3. Compose refuses to start with "set SOUSVIDE_VERSION in .env": the `.env` file is missing or
   not next to `compose.yaml`.
4. Port conflict (`address already in use`): something else uses 7676 on the published address
   (`ss -ltnp | grep 7676`); change the host side of the port mapping, not `SOUSVIDE_PORT` in the container.
5. Permission denied on `/data` or the database: a host directory used instead of the named volume
   must be writable by the image's non-root `sousvide` user.
6. `healthy` never reached but logs look fine: `curl http://localhost:7676/healthz` from inside
   (`docker compose exec sousvide ...`). With built-in TLS the image healthcheck uses HTTPS on
   `SOUSVIDE_PORT`; a wrong `SOUSVIDE_PORT` mapping or certificate load error shows up here. Do not remove the
   healthcheck.
7. Exit right after an upgrade: see E, and check the release notes for breaking schema changes.

## B. Reverse proxy and origin problems

| Symptom                                                        | Cause and fix                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in or signup returns 403 "Cross-origin request rejected"  | `SOUSVIDE_PUBLIC_ORIGIN` differs from the URL in the browser (scheme, host, port, trailing slash). Set it to the exact origin and restart. Forwarding headers do not replace it.                                                                                                  |
| Everyone gets locked out of sign-in or "too many requests"     | `SOUSVIDE_TRUST_PROXY` empty behind a proxy: all visitors share the proxy's IP bucket. Set it to the proxy's connecting IP/CIDR only. In Docker the app may see the bridge gateway: `docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide`. |
| Logs show every client as the proxy's IP                       | Same: `SOUSVIDE_TRUST_PROXY` wrong or the proxy does not send `X-Forwarded-For`. Never use `0.0.0.0/0`.                                                                                                                                                                           |
| Cookies not kept, redirect loops, no HSTS                      | Proxy terminates TLS but `SOUSVIDE_PUBLIC_ORIGIN` is `http://`; or `Host`/`X-Forwarded-Proto` are not forwarded. HTTPS mode needs an `https:` `SOUSVIDE_PUBLIC_ORIGIN`.                                                                                                           |
| Duplicate HSTS headers                                         | Proxy and app both send it: `SOUSVIDE_HSTS=off` in sousvide.                                                                                                                                                                                                                      |
| 413 on Takeout/avatar upload                                   | Proxy body limit: allow 256 MB on `/api/imports/` and 3 MiB on `/api/account/avatar`. An app-side rejection is sousvide's own 200 MiB/5 MiB limits.                                                                                                                               |
| Playback stops at a fixed interval, 502/504 on `/player/proxy` | Proxy read timeout or response buffering. Use about 300 s between reads, stream without buffering the whole video, no short total-duration timeout (live streams run long). Check every proxy in the chain.                                                                       |
| Nginx won't start after editing                                | A directive is set twice in the same scope (e.g. `proxy_read_timeout`); check included snippets.                                                                                                                                                                                  |
| `/metrics` 404                                                 | Expected in production without `SOUSVIDE_METRICS_TOKEN`.                                                                                                                                                                                                                          |

sousvide's docs describe no WebSocket requirement; the headers that matter are `Host`,
`X-Forwarded-Proto` and `X-Forwarded-For`. Verify: `curl --fail -I https://<domain>/healthz`
(expect `Strict-Transport-Security`) and `curl -I http://<domain>/healthz` (expect a redirect to
HTTPS). Examples for Caddy, nginx and Traefik: `/docs/install/reverse-proxy`.

## C. Playback fails

First decide scope: one video or all, VOD or live, signed in or anonymous, which browser.

1. **Private-mode 401 / anonymous problems.** In `SOUSVIDE_ACCESS=private` playback needs a signed-in
   user; in `public` an anonymous visitor needs a short-lived signed ticket minted by the watch
   page (reload the page if it is old).
2. **429 on the proxy.** Limits per user (per IP when signed out): 6 concurrent streams,
   a request burst of 120 then 4/s, and `SOUSVIDE_PROXY_DAILY_BYTES` per UTC day (429 until midnight, in
   memory: restart resets it). Raise `SOUSVIDE_PROXY_DAILY_BYTES` only if the bandwidth budget allows.
3. **Read the logs** for the first failing request:
   `docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'`.
   Users can enable Settings -> Player -> Send playback diagnostics (off by default, no video URLs
   or tokens) to get `[playback-diag]` stall events.
4. **Match the symptom** (details in `references/playback-symptoms.md`):
   - Stops at about 60 s, "YouTube stopped this stream because the server couldn't verify itself",
     "streamProtectionStatus: 2" or `[po-token]` errors, `GET /player/<id>` 502: the playback token
     (PO token) minter failed, or YouTube refused a token it minted (`"hasPoToken":true` with `"sps":2`
     or `3` in the `[sabr]` lines); usually an upstream change. `/readyz` shows the minter state, not
     whether YouTube accepts its tokens. Restart once; if it persists after the latest release, report it.
   - Many 503s on `videoplayback` then a redirect, stalls ~15 s: requests leaving from different IPs.
     The server pins upstream to IPv4 (see D); check nothing in front rewrites the egress address
     (a second proxy, VPN split routing, NAT64).
   - Live stream: `Playback failed (Shaka 1002)` or endless spinner for live: update to the newest
     release (the engine reloads dead URL sets).
   - Tab in the background never starts: playback needs a visible tab.
5. **Check the server can reach Google** from where it runs (D). A blocked IP looks like
   playback errors on every video and `GET /player/<id>` failures in the log.

## D. Connectivity, blocked IPs and the IPv4 pin

sousvide fetches from YouTube on the server, and Google video URLs are locked to the IP that
requested them. So the server pins its upstream transport to **IPv4** and needs working outbound
IPv4 even on a dual-stack host; IPv6 is not a workaround and an IPv6-only host will not work.

```sh
curl -4 -sS -m 15 -o /dev/null -w 'youtube v4: %{http_code}\n' https://www.youtube.com/
docker compose exec sousvide bun -e "console.log((await fetch('https://www.youtube.com/', {redirect:'manual'})).status)"
```

- No IPv4 route, DNS failure or firewall: allow outbound 443 to `youtube.com`,
  `*.googlevideo.com` (including `manifest.googlevideo.com`), `i.ytimg.com`, `*.ggpht.com`,
  `yt3.googleusercontent.com`, `www.google.com`, `jnn-pa.googleapis.com`. Do not allow-list a
  single media host.
- Connectivity fine but YouTube answers with bot checks, sign-in walls or 429/403 for many videos:
  the server's IP is blocked or challenged, typically a datacenter/VPS address. A residential
  egress usually works; nothing in sousvide can fix a blocked IP and nothing guarantees a
  residential IP will work. Options to offer: run from a home connection, or route the server's
  egress through another IPv4 address (the user's choice; it affects privacy and cost).
- Do not suggest forcing IPv6 or turning the pin off: there is no setting for it.

## E. Migrations, database and data

- Migrations run at startup. A failure appears in the first lines of the log; do not delete the
  database to "fix" it. Check free disk space and that the volume is writable.
- After an upgrade that fails: pre-1.0 releases can need a fresh database. Restore the pre-upgrade
  backup together with the previous image version (`sousvide-operate`); an old image on a migrated
  database is not a reliable rollback.
- Two servers on one database file, or a copied `.db` without its `-wal`/`-shm` files, causes
  odd errors or missing recent data. Stop all but one process.
- The admin CLI printing "No user named" or showing an empty instance: it used a different
  `SOUSVIDE_DATABASE_PATH` (it creates a new empty database). Run it in the container or with the server's
  exact environment.
- Users signed out after restoring or moving data: the `auth-secret` / `SOUSVIDE_AUTH_SECRETS` differ from
  the ones that signed their sessions.

## Reporting a bug

Collect: sousvide version (`/healthz` prints it), deployment method, host architecture, the
relevant log lines (redacted), the symptom's exact message, whether it affects one video or all.
Never include `auth-secret`, tokens or invite codes. Issues: <https://github.com/crutchcrew/sousvide/issues>;
security problems follow `SECURITY.md`, not a public issue.
