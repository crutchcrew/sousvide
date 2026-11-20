---
name: sousvide-deploy
description: Deploys a new sousvide instance (self-hosted YouTube front-end) with Docker Compose, plain Docker or from source, creates the first admin and puts it behind a reverse proxy with the right SOUSVIDE_PUBLIC_ORIGIN. Use when the user wants to install, set up, host or first-run sousvide, or asks how to expose it on a domain or LAN.
license: AGPL-3.0-only
compatibility: Needs a Linux host with Docker (Compose plugin) or Bun, a shell, curl, and outbound IPv4 HTTPS to YouTube. Network access to fetch the docs is helpful.
metadata:
  project: sousvide
---

# Deploy a sousvide instance

sousvide is a self-hosted, multi-user YouTube front-end: the server fetches and relays video, the
library lives in one SQLite file. Walk the user through the steps below and run commands for them
only where they say so. The user decides; you recommend.

## Ground rules

- **Ask before acting on a running instance** (restart, recreate, edit its `.env`). A fresh
  directory you were asked to create is fine.
- **Never print secrets.** The data directory holds an `auth-secret` signing key that can forge
  sessions. Do not `cat` it, paste it into chat or commit it. `.env` files may hold `SOUSVIDE_AUTH_SECRETS`
  or `SOUSVIDE_METRICS_TOKEN`: do not echo them back either.
- **Never invent options.** Every environment variable is listed in the
  `sousvide-configure/references/environment.md` file and in the docs. If a setting is not
  there, it does not exist.
- Keep the data directory and volume private (mode 700 for host directories).

## Finding the docs

Version-matched docs live in the instance itself: fetch `<instance>/docs/<slug>.md` first (admins
only, unless the instance sets `SOUSVIDE_PUBLIC_DOCS=true`). If that fails, use the website's
`https://sousvide.crutchcrew.org/docs/<slug>.md` (latest release), or <https://sousvide.crutchcrew.org/llms.txt>. Slugs used below:

- `/docs/getting-started/requirements`, `/docs/getting-started/quick-start`
- `/docs/install/docker`, `/docs/install/source`, `/docs/install/reverse-proxy`
- `/docs/configure/access`, `/docs/configure/public-instance`
- `/docs/reference/environment-variables`, `/docs/reference/admin-cli`, `/docs/reference/endpoints`

When a fetched page disagrees with this skill, the page wins for its own version.

## Steps

### 1. Choose a method

| Method                           | Pick it when                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker Compose** (recommended) | The host runs Docker with the Compose plugin. Simplest to upgrade and back up.                                                         |
| **Docker run**                   | Docker without Compose, or an existing orchestration to match.                                                                         |
| **From source**                  | No Docker, or the user wants to patch the code. Needs Bun (pinned in the repo's `package.json`) and Git; allow 2 GB RAM for the build. |

Images: `ghcr.io/crutchcrew/sousvide:<version>` for `linux/amd64` and `linux/arm64`. Tags omit the
`v` prefix. Choose a version from <https://github.com/crutchcrew/sousvide/releases> and pin it:
`latest` follows the newest release and `nightly` follows `main`, so a restart could change versions
under the user.

### 2. Check requirements

Ask or check, then report a short pass/fail list:

- Architecture is amd64 or arm64 (`uname -m`); Docker and the Compose plugin work
  (`docker compose version`).
- Roughly 2 CPU cores, 1 GB RAM and 1 GB disk per user for a small household (planning estimates,
  not measured minimums).
- **Outbound IPv4 HTTPS (TCP 443) to YouTube works from the server.** sousvide pins its upstream
  transport to IPv4 because Google video URLs are tied to the requesting IP; IPv6 is not a
  workaround, even on a dual-stack host. Test with `curl -4 -sI https://www.youtube.com | head -1`.
  Datacenter IPs can be blocked or challenged by YouTube; sousvide cannot fix that. If the user is
  on a VPS, warn them and point to `/docs/troubleshooting/connectivity`.
- DNS plus outbound 443 to `youtube.com`, `*.googlevideo.com`, `i.ytimg.com`, `*.ggpht.com`,
  `yt3.googleusercontent.com`, `www.google.com` and `jnn-pa.googleapis.com`. Do not allow-list a
  single media hostname: they vary.
- Bandwidth for every concurrent stream (the server receives it and sends it on).

### 3. Install

**Compose.** Make a directory for the install, copy `assets/compose.yaml` from this skill into it
(it mirrors the repository's `compose.yaml`) and create `.env` next to it:

```dotenv
SOUSVIDE_VERSION=<version without v>
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

```sh
docker compose config        # validates the file and the substitutions
docker compose pull
docker compose up -d
docker compose ps
docker compose logs sousvide
```

The service publishes only on `127.0.0.1:7676` until `SOUSVIDE_BIND_IP` is set, and stores
everything in the named volume `sousvide` mounted at `/data` (database, backups, signing key).
`docker compose down` keeps the volume; **`docker compose down --volumes` deletes the instance**:
never run it without explicit confirmation.

**Docker run.** See `/docs/install/docker`: same image, `-v sousvide:/data`,
`-p 127.0.0.1:7676:7676`, and the same `-e` variables as above.

**From source.** See `/docs/install/source`: `git checkout v<version>`, `bun install
--frozen-lockfile`, `bun run build:app`, then in `packages/app` copy `.env.example` to `.env`
(`chmod 600`), create a private `.data` directory and set `NODE_ENV=production`,
`SOUSVIDE_HOST=127.0.0.1`, `SOUSVIDE_DATABASE_PATH=.data/sousvide.db`, `SOUSVIDE_PUBLIC_ORIGIN`, then `bun run start`. The
docs include a systemd unit.

### 4. Health check

Run `scripts/check-instance.sh http://localhost:7676` (POSIX sh; it calls `/healthz`, and
`/readyz`, prints the status and exits non-zero on failure; it never prints secrets). With Docker
also check `docker inspect --format '{{.State.Health.Status}}' sousvide` reaches `healthy`; the
image's built-in healthcheck stays enabled. The first start creates the database and applies
migrations.

### 5. Create the first admin before exposing anything

The first account on an empty instance becomes the admin without an invite, in every registration
mode (even `closed`). So register it while only the user can reach the instance:

- Local machine: open `http://localhost:7676/signup`.
- Remote server: `ssh -N -L 7676:127.0.0.1:7676 user@server`, then open
  `http://localhost:7676/signup` on the user's computer.

Ask the user to confirm the account exists before moving on. Later, invite codes come from
`sousvide-admin create-invite` (see `/docs/reference/admin-cli`).

### 6. Expose it (only when the user wants other people to connect)

- **LAN only:** set `SOUSVIDE_BIND_IP` to the server's LAN address and `SOUSVIDE_PUBLIC_ORIGIN` to the URL
  browsers will type (scheme, host, non-default port, no trailing slash), then
  `docker compose up -d` (ask first if the instance is running).
- **Internet or domain:** use HTTPS through a reverse proxy (Caddy, nginx and Traefik examples in
  `/docs/install/reverse-proxy`) or the built-in TLS (`SOUSVIDE_TLS_CERT_PATH` and `SOUSVIDE_TLS_KEY_PATH`). Needed
  settings:
  - `SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com`: exact browser origin. Form posts are checked
    against it; a wrong value gives 403 "Cross-origin request rejected" on sign-in.
  - `SOUSVIDE_TRUST_PROXY`: only the proxy's connecting IP or CIDR, never `0.0.0.0/0` or `::/0`. Empty
    behind a proxy makes every visitor share one rate-limit bucket. For a host proxy reaching a
    Docker published port the app may see the bridge gateway:
    `docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide`.
  - The proxy forwards `Host`, `X-Forwarded-Proto` and `X-Forwarded-For`, allows 256 MB bodies on
    `/api/imports/` and long read timeouts for `/player/proxy`.
  - If the proxy compresses responses, it removes the browser's `Accept-Encoding` header from the
    forwarded request (nginx `proxy_set_header Accept-Encoding "";`, Caddy `header_up -Accept-Encoding`)
    so only the proxy compresses. Otherwise sousvide gzips its own text responses. See
    `/docs/install/reverse-proxy#response-compression`.
  - Keep port 7676 off the public interface (loopback or a private Docker network).
- Hand the rest to the `sousvide-configure` skill (`/docs/configure/public-instance` checklist).

Verify after exposing: `curl --fail -I https://<domain>/healthz`, `curl -I http://<domain>/healthz`
redirects to HTTPS, sign in once, then play a video for a few minutes.

## Done when

`/healthz` and `/readyz` return 200, the first admin exists, `SOUSVIDE_PUBLIC_ORIGIN` matches the URL in
the browser, and the user knows where the data lives and that `sousvide-operate` covers backups
and upgrades. Report problems with the `sousvide-troubleshoot` skill.
