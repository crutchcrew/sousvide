---
name: sousvide-operate
description: Day-2 operations for a sousvide instance - backups and restore, safe upgrades with pinned image tags, health and Prometheus monitoring, and reading logs. Use when the user wants to back up, restore, migrate, upgrade or update sousvide, set up monitoring or alerts, scrape /metrics, or inspect what the server is logging.
license: AGPL-3.0-only
compatibility: Needs shell access to the host running sousvide (docker compose, docker, or the source checkout). Network access to fetch the docs is helpful.
metadata:
  project: sousvide
---

# Operate a sousvide instance

## Ground rules

- **Ask before anything that stops, restarts or recreates a running instance**, and before
  restoring over existing data. State the downtime.
- **Back up before every upgrade or restore**, and save the current data before replacing it.
- **Never print secrets.** The data directory holds `auth-secret` (forges sessions). Do not `cat`
  it; copy it as a file. `.env` files can hold `SOUSVIDE_AUTH_SECRETS`/`SOUSVIDE_METRICS_TOKEN`. Backups containing
  the key are secrets themselves: private location, mode 700, not a shared drive.
- **Never run `docker compose down --volumes`, `docker volume rm` or `rm -rf` on a data directory**
  unless the user explicitly wants to destroy the instance.
- Do not run `sousvide-admin` during an offline copy.

## Finding the docs

Fetch `<instance>/docs/<slug>.md` first (version-matched; admins, or anyone with
`SOUSVIDE_PUBLIC_DOCS=true`), else `https://sousvide.crutchcrew.org/docs/<slug>.md` or `https://sousvide.crutchcrew.org/llms.txt`. Slugs: `/docs/operate/backups`,
`/docs/operate/upgrades`, `/docs/operate/monitoring`, `/docs/operate/limits`,
`/docs/reference/endpoints`.

## Backups

SQLite runs in WAL mode: **copying only a live `sousvide.db` can miss committed data** still in
`sousvide.db-wal`. A good backup is one of:

1. **The built-in job's copies.** The server writes consistent copies (`VACUUM INTO`, integrity
   checked) named `sousvide-<timestamp>.db` into `SOUSVIDE_BACKUP_DIR` (default `<database directory>/backups`;
   `/data/backups` in the image). First run one minute after startup when no backup exists or the
   newest is 24 h old, then about every 24 h (+-10% jitter). Retention: the 7 newest daily copies
   plus 4 Sunday copies. Check recent ones exist:
   `docker compose exec sousvide ls -l /data/backups`. They live in the same volume, so **copy them
   off the host or disk**; they do not contain `auth-secret` or configuration.
2. **An offline copy of the whole data directory** (the image has no `sqlite3` CLI, so
   a live copy is not possible): run `scripts/backup-compose.sh <dest-dir>` after the user agrees. It stops
   the service, `docker cp`s `/data` (WAL and SHM included) and starts it again. For plain Docker:
   `docker stop sousvide`, `docker cp sousvide:/data <dest>/data`, `docker start sousvide`.
3. **Source installs with `sqlite3`:** from `packages/app`, with `db` set to the instance's
   `SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` in the source guide):
   `sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"` (`mode=rw` fails on a
   missing file instead of creating an empty database), then
   `sqlite3 'file:<copy>?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'`. It should
   print `ok` and the number of accounts; `no such table: users` means an empty or wrong copy.

Also keep: the generated `auth-secret` (or the configured `SOUSVIDE_AUTH_SECRETS`), the env file, the Compose
file and any TLS files. If `SOUSVIDE_DATA_DIR` or `SOUSVIDE_BACKUP_DIR` is outside `/data`, back that up too.
Offer a periodic **restore test** on an isolated instance.

## Restore

1. Ask, then stop the server and all CLI processes. Save a copy of the current data first.
2. Use the app version that made the backup. For a built-in-job or `.backup` copy: replace
   `SOUSVIDE_DATABASE_PATH` with it and **remove the old `-wal` and `-shm` files** beside it. For a
   directory copy: replace the whole directory so database, WAL and SHM stay together.
3. Restore `auth-secret` (or `SOUSVIDE_AUTH_SECRETS`) and the env settings at their configured paths. Keep
   the service user's ownership and private permissions (the image runs as the non-root
   `sousvide` user).
4. Start the service; check `/healthz`, `/readyz`, logs, sign-in, subscriptions and history.
   For a stopped container `docker cp` does not delete old files: move the old contents aside first.

## Upgrades

sousvide is pre-1.0: a release may change the schema in a way that needs a **fresh database and a
re-import**; never assume in-place upgrades work. Process:

1. Read the target release notes (<https://github.com/crutchcrew/sousvide/releases>) and
   `packages/app/changelog/<version>.md` for each version in between; tell the user about breaking
   changes.
2. Record the current version (`docker compose images`, or the `ok v<version>` line from
   `curl http://localhost:7676/healthz`).
3. Take a backup (above) including `auth-secret` and the configuration.
4. Change `SOUSVIDE_VERSION` in the Compose `.env` to the new tag (no `v`). **Pin an explicit
   version**: `latest` tracks the newest release and `nightly` tracks `main`; a restart on a floating
   tag upgrades silently.
5. With the user's OK:
   ```sh
   docker compose pull sousvide
   docker compose up -d sousvide
   docker compose logs --tail 100 sousvide
   ```
   Migrations run at startup. Wait for `healthy`, then run `sousvide-deploy/scripts/check-instance.sh` and sign in.
6. **Rollback** means restoring the pre-upgrade backup _together with_ the previous image version.
   Starting an old image on a migrated database is not a reliable rollback.

`docker run` installs: pull, stop and remove the old container, recreate it with the same volume
and variables (never remove the volume). Source installs: check out the release tag, `bun install
--frozen-lockfile`, `bun run build:app`, restart.

## Monitoring

- `GET /healthz`: liveness; `ok v<version>` (200) or `error v<version>` (503). The image checks it
  every 30 s; keep the built-in healthcheck.
- `GET /readyz`: 200 when database, migrations, upstream circuits and the playback token minter are
  ready, 503 when degraded. Without the metrics token it returns only a status; with
  `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>` it returns detailed JSON checks.
- `GET /metrics`: Prometheus text, bearer token required. Set `SOUSVIDE_METRICS_TOKEN` (>= 32 chars). Unset:
  404 in production, and only direct loopback clients outside production (forwarded headers are
  ignored).

Prometheus scrape job (keep the token in a file with restricted permissions; write it there
without echoing it):

```yaml
scrape_configs:
  - job_name: sousvide
    honor_labels: true
    metrics_path: /metrics
    static_configs:
      - targets: ['sousvide:7676']
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/sousvide-token
```

For a remote HTTPS target add `scheme: https` and the hostname and TLS port. The repository ships
`deploy/grafana-dashboard.json` (import in Grafana) and `deploy/prometheus-alerts.yml` (list under
Prometheus `rule_files`): requests, proxy streams, cache, upstream circuits, jobs, PO tokens, SQLite.

## Reading logs

```sh
docker compose logs --tail 200 sousvide                 # recent
docker compose logs -f sousvide                         # follow
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|auth|po-token|playback-diag)\]'
sudo journalctl -u sousvide -n 200 --no-pager           # systemd source install
```

Tags: `[auth] signin failed ip=<ip> user=<name>` (one line per wrong credential; the password is
never logged), `[limit]` throttling, `[proxy]` upstream failures, `[sabr]` unusual SABR responses,
`[po-token]` token minter problems, `[playback-diag]` client events (only if users opted in). Quote
only the relevant lines to the user and avoid pasting full logs that might include IPs of other
people. If the proxy hides client IPs (all sign-in failures show one IP), `SOUSVIDE_TRUST_PROXY` is wrong:
see `sousvide-configure`. Failure analysis: `sousvide-troubleshoot`.

A fail2ban filter for sign-in failures is in `/docs/operate/limits`; enforce bans where real client
connections arrive (usually the proxy host).
