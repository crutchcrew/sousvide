---
title: Backups and restore
description: How the automatic backup job works, how to take a consistent copy by hand, and how to restore one.
---

## Backups

SQLite runs in WAL mode. Do not copy just a live `sousvide.db`: recent committed data can still be
in `sousvide.db-wal`. Use SQLite's backup mechanism or stop all processes that write the database
before copying the data directory. Do not run the admin CLI during an offline copy.

The backup job first runs one minute after the server starts if no backup exists, or when the
newest backup is 24 hours old (at least one minute after startup). It then runs about every 24 hours
with ±10% jitter. It takes consistent database copies with `VACUUM INTO`, checks their
integrity, and retains the seven most recent daily copies plus four Sunday copies (these sets can
overlap). They are written to `SOUSVIDE_BACKUP_DIR`, by default `backups` beside the database. Check logs
for backup failures and keep copies on another disk or host; a backup inside the same volume does
not protect against losing that volume. These database copies do not include the signing key or
configuration. Back up both the database and the full data directory, which contains
`SOUSVIDE_DATA_DIR/auth-secret` when the key is generated there.

For a live source instance, install the `sqlite3` command on the host and use `.backup`. Run from
`packages/app` with `db` set to your `SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` in the
[source guide](../install/source.md)), and replace the backup path if you want another one. With
`mode=rw`, `sqlite3` stops with an error when that file is missing instead of creating an empty
database:

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

The check should print `ok` and then the number of accounts. An error such as
`no such table: users` means the copy is empty or came from the wrong file: check `db` and back up
again. Also copy `SOUSVIDE_DATA_DIR/auth-secret` if generated, and securely
save your environment file, configured `SOUSVIDE_AUTH_SECRETS`, Compose configuration and any TLS files. The
Docker image does not include the `sqlite3` CLI. An offline container copy needs no extra tools:

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

For a container named `sousvide` without Compose, use `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"`, and `docker start sousvide`. Keep the entire copied
directory, including any WAL and SHM files. If your `SOUSVIDE_DATA_DIR` or `SOUSVIDE_BACKUP_DIR` is outside `/data`,
back it up separately.

## Restore

1. Stop the server and all CLI processes. Save a copy of its current data before replacing anything.
2. Use the app version that created the backup. For a SQLite `.backup` or automated database copy,
   replace `SOUSVIDE_DATABASE_PATH` and remove the old destination's `-wal` and `-shm` files before starting.
   Those stale files belong to the replaced database. For an offline directory copy, replace the
   entire directory, preserving its matching database, WAL and SHM files together.
3. Restore the generated `auth-secret` or configured `SOUSVIDE_AUTH_SECRETS` and environment settings. Put
   files back at the configured paths. Ensure the service user can read and write the data
   directory; Docker runs as the non-root `sousvide` user, so preserve its ownership and private key
   permissions.
4. Start the service. Check `/healthz`, `/readyz`, logs, sign-in, subscriptions and watch history.

For a stopped Docker container, `docker cp` can copy restored files into `/data`; it does not delete
old destination files, so clear or move the old contents first after saving them. Do not mix a
backup database with WAL files from the previous installation. Test restoration periodically on an
isolated instance so you know the backups are usable.
