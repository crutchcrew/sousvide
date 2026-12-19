---
title: Docker and Compose
description: Run sousvide with docker run or Compose, keep its data on a volume and create the first admin account.
---

The image is `ghcr.io/crutchcrew/sousvide:<version>`, for `linux/amd64` and `linux/arm64`. Choose a
version from the [GitHub Releases page](https://github.com/crutchcrew/sousvide/releases) and use its
tag without the leading `v`. The image tags:

| Tag               | Points to                                                     |
| ----------------- | ------------------------------------------------------------- |
| `0.1.0`           | That release. Pin this one.                                   |
| `0.1`             | The newest patch release of 0.1                               |
| `latest`          | The newest stable release                                     |
| `0.1.1-nightly.3` | One nightly prerelease, built from a merge to `main`          |
| `nightly`         | The newest nightly prerelease: unreleased work that can break |
| `sha-<commit>`    | The nightly of one commit, by its first seven characters      |

Pin an explicit version so a restart does not silently select a new release.

The image listens on port **7676**, runs as a non-root user and stores the SQLite database at
`/data/sousvide.db`. A named volume mounted at `/data` preserves the database, generated signing key,
image cache and [backups](../operate/backups.md) when the container is replaced. Docker
initializes a new named volume with the
image's directory ownership. If you use a host directory instead, make it writable by the image's
user first.

## Using docker run

1. Install Docker and choose the image version from GitHub Releases:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Start the container with persistent storage and local-only access:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Check startup:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   The first start creates the database and applies migrations. The image checks `/healthz` every
   30 seconds, with a 10-second startup grace period, a 5-second timeout and three retries. Wait for
   `healthy`; inspect the logs if startup fails. Keep the image's built-in healthcheck.

4. Follow [Create the first admin account](#create-the-first-admin-account) below.

## Using Compose

1. Install Docker Engine and the Docker Compose plugin. Download the `compose.yaml` of the release
   you chose into a new directory for the installation:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Create a `.env` file beside `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose uses this file to fill in the service settings. `private` requires sign-in;
   `public` allows anonymous browsing and playback. Registration can be `invite`, `open` or
   `closed`. The first account can register in every mode and becomes admin.

3. Pull and start:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   The service inherits the image's healthcheck and uses a named volume for `/data`.
   `docker compose down` preserves that volume. `docker compose down --volumes` deletes it and
   removes your accounts, library, signing key and backups; use it only to discard the instance.

4. Follow the account setup below.

## Create the first admin account

Open `http://localhost:7676` and register your account. No invite is required on an empty instance.
The first account becomes admin. Do this while the service is reachable only by you.

On a remote host, keep the loopback binding and connect through an SSH tunnel from your computer:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Then open `http://localhost:7676` on your computer and register there.

After registration, set `SOUSVIDE_PUBLIC_ORIGIN` to the exact URL your browsers will use, including scheme
and port. Form posts are checked against it; behind a reverse proxy this setting is required.
For LAN access with Compose, set `SOUSVIDE_BIND_IP` to the server's LAN IP and recreate the service
with `docker compose up -d`. With `docker run`, stop and remove the container, then repeat the run
command with the LAN binding and origin, keeping the same named volume.

Use HTTPS before sending credentials over the internet. If you add a reverse proxy, configure
`SOUSVIDE_TRUST_PROXY` with only its connecting IPs or CIDRs and forward `Host`, `X-Forwarded-Proto` and
`X-Forwarded-For`. The [reverse proxy and HTTPS guide](reverse-proxy.md)
contains the deployment details.

## Optional WARP sidecar

`compose.yaml` ships a `warp` service, commented out, that runs Cloudflare WARP in a second container
and sends sousvide's YouTube traffic through it. Turn it on if YouTube shows your server its bot
check, as it often does on a cloud address, or if you would rather Google not see your server's
address. Read [running on a cloud address](../troubleshooting/connectivity.md#running-on-a-cloud-address)
first. Cloudflare sees the YouTube traffic that goes through it, and its
[terms](https://www.cloudflare.com/application/terms/) apply. The container does not start until you
accept them.

1. In `compose.yaml`, uncomment the `warp` service, the `depends_on` block of the `sousvide`
   service and the `warp` entry under `volumes`.

2. Add these lines to `.env`. The last one accepts Cloudflare's terms:

   ```dotenv
   SOUSVIDE_YOUTUBE_PROXY=http://warp:1080
   SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL=http://warp:1081/rotate
   WARP_ACCEPT_TOS=yes
   ```

3. Check the file and start both containers:

   ```sh
   docker compose config
   docker compose up -d --wait
   docker compose logs warp
   ```

The `warp` service uses `ghcr.io/crutchcrew/sousvide-warp` at the same version as sousvide and
publishes no ports: only sousvide reaches it, on the Compose network. A named volume keeps its WARP
registration across restarts. sousvide starts once the sidecar reports that WARP is on.
WARP runs in proxy mode, which needs no TUN device, so the service asks for no extra capability. If
`docker compose logs warp` shows that WARP will not connect on your host, add `cap_add: [NET_ADMIN]`
to the `warp` service.
