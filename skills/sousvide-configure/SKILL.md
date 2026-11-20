---
name: sousvide-configure
description: Configures a running or planned sousvide instance - environment variables, access mode (private or public), registration and invites, the admin CLI, rate and bandwidth limits, HSTS and TLS, trusted proxies, metrics, SponsorBlock - and runs the public-instance checklist. Use when the user wants to change a sousvide setting, open or close registration, create an invite, promote a user, reset a password, or harden an instance before exposing it.
license: AGPL-3.0-only
compatibility: Needs shell access to the host or container running sousvide (docker compose, docker, or the source checkout). Network access to fetch the docs is helpful.
metadata:
  project: sousvide
---

# Configure a sousvide instance

Settings are environment variables on the server process, validated at startup by the schema in
`packages/app/src/server/config.ts`. `references/environment.md` (in this skill) lists every
variable with its type, default and meaning: read it instead of guessing, and **never suggest a
variable that is not in it**.

## Ground rules

- **Ask before changing a running instance.** Show the exact edit, say that it needs a restart
  (a few seconds of downtime; users stay signed in) and wait for a yes. Offer a backup first when
  the change is risky (`sousvide-operate` skill).
- **Never print secrets.** `SOUSVIDE_AUTH_SECRETS`, `SOUSVIDE_METRICS_TOKEN` and the `auth-secret` file under the
  data directory must not appear in chat, logs or commits. When showing the current environment,
  redact them. Generate new secrets with `openssl rand -base64 48` (>= 32 chars) and write them
  straight into the env file or secret store without echoing.
- Keep the data directory private. Database backups exclude `auth-secret`.
- If a change is only about getting the instance running, use `sousvide-deploy`; for failures use
  `sousvide-troubleshoot`.

## Finding the docs

Fetch `<instance>/docs/<slug>.md` first (version-matched; admins, or anyone when the instance sets
`SOUSVIDE_PUBLIC_DOCS=true`), else the website's `https://sousvide.crutchcrew.org/docs/<slug>.md` or `https://sousvide.crutchcrew.org/llms.txt`. Slugs:
`/docs/reference/environment-variables`, `/docs/reference/admin-cli`, `/docs/configure/access`,
`/docs/configure/public-instance`, `/docs/install/reverse-proxy`, `/docs/operate/limits`.

## 1. Read the current configuration

Docker Compose (run in the install directory):

```sh
docker compose config --quiet               # validates the files; never print the resolved config, it holds secrets
docker compose exec sousvide env | awk -F= '/^SOUSVIDE_AUTH_SECRETS=|^SOUSVIDE_METRICS_TOKEN=|^SOUSVIDE_CANARY_WEBHOOK_URL=/ { print $1 "=<hidden>"; next } /^(SOUSVIDE_|NODE_ENV=)/ { print; next } { print $1 "=<hidden>" }' | sort
```

This prints the values of sousvide's settings (all named `SOUSVIDE_*`) except the secrets
`SOUSVIDE_AUTH_SECRETS`, `SOUSVIDE_METRICS_TOKEN` and `SOUSVIDE_CANARY_WEBHOOK_URL` (which can hold a
token), and only the names of everything else.
Docker run: `docker exec sousvide env | awk ...` the same way. From source: read
`packages/app/.env` but show only names and non-secret values. Then summarise: access mode,
registration mode, `SOUSVIDE_PUBLIC_ORIGIN`, `SOUSVIDE_TRUST_PROXY`, TLS and HSTS, metrics, limits.

A variable put in the Compose `.env` reaches the container **only if the service's
`environment:` block references it**. The shipped file passes `SOUSVIDE_PUBLIC_ORIGIN`, `SOUSVIDE_ACCESS`,
`SOUSVIDE_REGISTRATION` and `SOUSVIDE_TRUST_PROXY`; anything else (`SOUSVIDE_HSTS`, `SOUSVIDE_METRICS_TOKEN`, ...) needs a
new line there, for example `HSTS: ${SOUSVIDE_HSTS:-on}`.

## 2. Apply a change

1. Edit the env file or the `environment:` block.
2. Compose: `docker compose up -d` (recreates the container with the new environment; the volume
   stays). Docker run: remove and recreate the container with the same `-v sousvide:/data`. Source:
   restart the process or systemd unit.
3. Check `docker compose logs --tail 50 sousvide`. In production an invalid value stops startup with
   `Invalid configuration:` followed by `VARIABLE: reason`; fix the named variable.
4. Run `sousvide-deploy/scripts/check-instance.sh <url>` (`/healthz`, `/readyz`).

## 3. Common tasks

**Access mode** (`SOUSVIDE_ACCESS`). `private` (default): everything needs sign-in. `public`:
visitors browse and watch anonymously, but personal data still needs an account. Public mode relays
video for strangers through the server: bandwidth, YouTube's view of the server's IP and the
anonymous rate limits matter. Anonymous playback uses short-lived signed tickets from the watch
page. Private playlists stay private in both modes.

**Registration** (`SOUSVIDE_REGISTRATION`). `invite` (default), `open`, or `closed`. The first
account on an empty instance registers without an invite in every mode and becomes admin.

**Invites and users** (`sousvide-admin` in the image, `bun run admin --` from source in
`packages/app` with the same `.env`/database). Usernames are trimmed and lowercased.

```sh
docker compose exec sousvide sousvide-admin create-invite        # single-use six-letter code, valid 72 hours (max 20 active)
docker compose exec sousvide sousvide-admin promote alice        # running server notices within 5 minutes
docker compose exec sousvide sousvide-admin reset-password alice # prints a temporary password
```

Treat the printed invite code and temporary password as secrets: show them only to the user who is
running the command and tell them to hand them over privately. `reset-password` signs the user out
everywhere and revokes their API tokens (a running server still accepts an already issued access
token and a TV sign-in the user approved for up to ten minutes, and a cached API token or password
for up to five; a restart ends them at once).
The CLI works directly on `SOUSVIDE_DATABASE_PATH`; a wrong path creates a separate empty database. The last
admin cannot delete their account. The older image may lack `sousvide-admin`: upgrade first.

**Behind a reverse proxy.** Set `SOUSVIDE_PUBLIC_ORIGIN` to the exact browser origin, and `SOUSVIDE_TRUST_PROXY` to
only the proxy's connecting IP or CIDR (never `0.0.0.0/0`). Leave `SOUSVIDE_TLS_*` and `SOUSVIDE_HTTP_REDIRECT_PORT`
unset when the proxy terminates TLS. If the proxy already sends HSTS set `SOUSVIDE_HSTS=off`. Details and
Caddy/nginx/Traefik examples: `/docs/install/reverse-proxy`.

**HTTPS and HSTS.** HTTPS mode is on when the app serves TLS or `SOUSVIDE_PUBLIC_ORIGIN` starts with
`https:`. HSTS is then sent unless `SOUSVIDE_HSTS=off`. Before `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` confirm every
subdomain uses HTTPS: browsers cache HSTS for `SOUSVIDE_HSTS_MAX_AGE` seconds (one year by default), so
start with a small `SOUSVIDE_HSTS_MAX_AGE` when unsure.

**Limits.** `SOUSVIDE_PROXY_DAILY_BYTES` caps relayed video per user (per IP when signed out) per UTC day;
the rest (sign-in, registration, search, imports, player) are fixed in code and in memory, see
`/docs/operate/limits`. Behind a proxy with empty `SOUSVIDE_TRUST_PROXY`, everyone shares one IP bucket.

**Metrics.** `SOUSVIDE_METRICS_TOKEN` (>= 32 chars) enables bearer-token access to `/metrics` and detailed
`/readyz`; unset means 404 in production. Details in the `sousvide-operate` skill.

**SponsorBlock.** `SOUSVIDE_SPONSORBLOCK_URL` points at a mirror; set it to an empty value to turn the
feature off (no outbound requests, no player setting). `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED=false` turns off
dislike counts (no outbound requests, no Show dislikes setting); `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`
points them at a same-format proxy.

**Rotating signing keys.** Put the new secret first in comma-separated `SOUSVIDE_AUTH_SECRETS`, restart, keep
the old one for at least 6 hours (playback tickets), then drop it and restart again.

## 4. Public-instance checklist

Go through it with the user before exposing an instance; report pass/fail per line.

- [ ] First admin registered before the port was reachable by others.
- [ ] `SOUSVIDE_ACCESS=private` unless anonymous use is intended; if `public`, bandwidth budget and
      `SOUSVIDE_PROXY_DAILY_BYTES` reviewed.
- [ ] `SOUSVIDE_REGISTRATION=invite` (or `closed`), not `open`, unless intended.
- [ ] HTTPS in front; `SOUSVIDE_PUBLIC_ORIGIN` is the exact `https://` origin.
- [ ] `SOUSVIDE_TRUST_PROXY` lists only the proxy; port 7676 not published on a public interface.
- [ ] `SOUSVIDE_HSTS` on, or off only because the proxy sends it.
- [ ] `/metrics` blocked at the proxy or protected by a `SOUSVIDE_METRICS_TOKEN` of >= 32 chars.
- [ ] Proxy body limits: 256 MB on `/api/imports/`, 3 MiB on `/api/account/avatar`, long read
      timeout for `/player/proxy`.
- [ ] Data volume and backups private and copied off-host; `auth-secret` backed up separately.
- [ ] Container runs as its default non-root user; image version pinned.
- [ ] Failed sign-ins are logged (`[auth] signin failed ip=... user=...`); optional fail2ban filter
      from `/docs/operate/limits`.
- [ ] `SOUSVIDE_PUBLIC_DOCS` only set to `true` if the instance docs may be public.
