---
title: From source
description: Build sousvide with Bun, start it in production and run it as a Linux systemd service.
---

Use **Bun 1.4.5**, the version pinned in [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Install Git and Bun
before starting. Allow at least 2 GB of RAM for the build as a planning estimate. Run application
commands as an ordinary user.

## Clone and build

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Choose a release from the [GitHub Releases page](https://github.com/crutchcrew/sousvide/releases)
and replace `<version>` with the release tag's version without its leading `v`. Install from the
repository root: one lockfile covers all workspace packages. The root build command builds the web
application in `packages/app`.

## Configure and run

Change to the application directory and create its environment file:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Edit `.env` with these initial settings, retaining any other settings you need:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun loads `.env` from the working directory. Relative database and migration paths are resolved
from that directory. Leave `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations` for this layout. The data directory
defaults to the database's directory, so `.data` holds the database and generated signing key;
database backups go in `.data/backups` by default. The backup job first runs one minute after the server starts if no backup exists, or when the newest backup is 24 hours old, then about every 24 hours with ±10% jitter while it runs. These database backups
do not include the signing key; keep the database backups and also make a full copy of `.data`,
which includes the key.

The server keeps its database and backups private, whatever the process umask: it creates a missing
data or backup directory with mode `0700`, and the database, its `-wal` and `-shm` files and each
backup with mode `0600`. It does not change the mode of a directory or file that already exists, so
give the paths you manage yourself, such as a `SOUSVIDE_BACKUP_DIR` on another disk, to the service
user with mode `0700`. If other users can read an existing backup directory, the server logs a
warning once. A database you restore by hand keeps the mode of the copied file and passes it on to
its new `-wal` and `-shm` files, so keep restored files at `0600`.

```sh
bun run start
```

Startup creates the database and runs migrations. From another terminal, check
`curl --fail http://localhost:7676/healthz`, then open `http://localhost:7676` and register.
The first account becomes admin without an invite, even if registration is closed. On a remote
host, use the [SSH tunnel example](docker.md#create-the-first-admin-account) to register before
exposing the service.

After registration, set `SOUSVIDE_PUBLIC_ORIGIN` to the browser-facing URL and restart. Keep the loopback
binding when a reverse proxy runs on the same host. The
[reverse proxy guide](reverse-proxy.md) covers HTTPS and forwarded headers. For administration, run `bun run admin -- promote <username>` from `packages/app` against
the same `.env` and database.

## Linux systemd service

This example uses a dedicated `sousvide` user, a built checkout at `/opt/sousvide`, Bun at
`/usr/local/bin/bun` and data at `/var/lib/sousvide`. Check `command -v bun` and adjust `ExecStart`
to an absolute executable path readable by the service user. A Bun installation under your own
home directory may not be accessible to that user.

Build the checkout as above before enabling the service. Keep the checkout and its dependencies
readable by the service user. Create the user and data directory:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Create `/etc/sousvide.env`, owned by root with mode `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Create `/etc/systemd/system/sousvide.service`:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Start the service and inspect its logs:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Register the first admin while access is local, as described above. If you already registered
using the manual setup, stop that process and move the contents of its `.data` directory (the
database with its `-wal` and `-shm` files, and the `auth-secret` signing key) directly into
`/var/lib/sousvide`, not the `.data` directory itself, before starting systemd. Update ownership
to `sousvide`.
Do not run two servers against the database. Set the final `SOUSVIDE_PUBLIC_ORIGIN` in `/etc/sousvide.env`
when configuring external access, then run `sudo systemctl restart sousvide`.
