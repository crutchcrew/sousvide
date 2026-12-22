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

The image creates `/data` with mode `0700`, so a new named volume starts private, and the server
creates the database, its `-wal` and `-shm` files and each backup with mode `0600`. It does not
change the mode of a host directory or volume that already exists, including one mounted for
`SOUSVIDE_BACKUP_DIR`: give it mode `0700` yourself. If other users can read an existing backup
directory, the server logs a warning once. A database you restore by hand keeps the mode of the
copied file and passes it on to its new `-wal` and `-shm` files, so keep restored files at `0600`.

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

## Local network announcement (Bonjour)

Set `SOUSVIDE_ENABLE_BONJOUR=on` in the container environment and use a
`SOUSVIDE_PUBLIC_ORIGIN` that the TV can reach, such as `https://sousvide.home.arpa`. With HTTPS,
the certificate must be valid for that name and trusted by the TV. Set `SOUSVIDE_BONJOUR_NAME` to
choose a display name. Bonjour defaults to off and runs only with `bun run start` or the image.
See [environment variables](../reference/environment-variables.md).

The repository's `compose.yaml` forwards no Bonjour setting, so `SOUSVIDE_ENABLE_BONJOUR=on` in `.env` alone announces nothing. Add `SOUSVIDE_ENABLE_BONJOUR: 'on'` and, optionally, `SOUSVIDE_BONJOUR_NAME` under the service's `environment:` block, then recreate the container with `docker compose up -d`.

Bonjour advertises `_sousvide._tcp` over IPv4 link-local multicast (`224.0.0.251`, UDP 5353).
Devices must share the local network. Guest networks, Wi-Fi client isolation and separate VLANs
block discovery. On hosts with multiple interfaces, the OS picks the outgoing multicast interface. The announcement carries only the server's IPv4 address on that interface, so a host on several networks (for example a LAN, a VPN and Docker bridges) announces just that one. If the OS cannot determine it, no address record is sent. Avoid running
Bonjour in a container whose VPN controls the default multicast route. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Default Docker bridge.** Expect link-local multicast to stay inside the Docker network. This setup has not been tested on a real LAN.
- **Host networking on Linux.** To put the container on the LAN, use `network_mode: host` and remove `ports:`, which Docker ignores in this mode. The app binds directly to the host. The image sets `SOUSVIDE_HOST=0.0.0.0`, so without the port mapping the app listens on every host interface: restrict access with the host firewall. Do not set `SOUSVIDE_HOST` to a single address, because the image's healthcheck requests `localhost`, so the container would become unhealthy and `docker compose up -d --wait` would fail. If you do, override `healthcheck.test` to request that address, for example `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. This override is untested and needs changes for TLS. This setup is untested. On Docker Desktop for Mac and Windows, host networking is opt-in from 4.34 and works at layer 4 without direct access to host interfaces. Expect Bonjour discovery to fail there. [Docker host networking](https://docs.docker.com/engine/network/drivers/host/)
- **mDNS reflector.** On a Linux Docker host, Avahi's `enable-reflector=yes` can relay mDNS between the Docker bridge and the LAN, but that does not make the instance reachable: with the app on a Docker bridge, the address is looked up inside the container, so the announced A record is the container's bridge address, which the LAN cannot reach. A reflector forwards the packets but does not change that address. Use host networking on Linux or a static Avahi service file on the host, which announces the host's own address. This setup is untested. [Avahi daemon configuration](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi on the host or in a container with host networking.** Keep `SOUSVIDE_ENABLE_BONJOUR=off` and publish `_sousvide._tcp` with a static file under `/etc/avahi/services/`. Set the port and TXT values for your instance. This example is untested. [Avahi static service files](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

Coexistence with Avahi on the same host was checked only in an isolated network namespace during
prototyping. Apple TV, macOS mDNSResponder and a real LAN were not tested. If a name is already in use
during startup, the DNS label gets a numbered suffix and the display name stays the same.
Simultaneous probes do not resolve ties. Conflicts after announcement only produce a warning. Only queries sent from UDP port 5353 are answered; legacy unicast queries from other ports get no reply. If the server listens on an OS-chosen port (`PORT=0`), nothing is announced.

Enabling Bonjour shares the origin, display name and server address with devices on the local
network. The DNS target is a generated name. The system hostname and software version are omitted.
Anyone on the LAN can advertise a fake instance. Clients must treat a discovered address like one typed by hand: call `GET /api/instance` before pairing. Client discovery is not part of this release.

## Optional WARP sidecar

`compose.yaml` has a `warp` service, commented out, that runs Cloudflare WARP in a second container
and sends sousvide's YouTube traffic through it. Turn it on if YouTube shows your server its bot
check, as it often does on a cloud address. Read
[running on a cloud address](../troubleshooting/connectivity.md#running-on-a-cloud-address) first.

Before you turn it on:

- It does not always help. Many people share WARP's addresses, and YouTube refuses some of them for
  hours at a time. sousvide then asks for a new one, which may be refused too. If YouTube works from
  your server today, you don't need WARP.
- Cloudflare sees the YouTube traffic that goes through WARP, and its
  [terms](https://www.cloudflare.com/application/terms/) apply. The container does not start until
  you accept them.
- sousvide publishes no image of the sidecar: it contains Cloudflare's client, which sousvide has
  no licence to redistribute. Docker builds the image on your machine from sousvide's repository. If
  the build cannot find `git`, install it on the Docker host.
- WARP needs outbound UDP. On a network that only lets TCP out, it stays disconnected.
- The sidecar looks up each host name with your server's DNS resolver before it hands the connection
  to WARP, so that resolver still sees which Google hosts sousvide asks for.

1. In `compose.yaml`, uncomment the `warp` service, the `depends_on` block of the `sousvide`
   service and the `warp` entry under `volumes`.

2. Add these lines to `.env`. The last one accepts Cloudflare's terms:

   ```dotenv
   SOUSVIDE_YOUTUBE_PROXY=http://warp:1080
   SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL=http://warp:1081/rotate
   WARP_ACCEPT_TOS=yes
   ```

3. Check the file and start both containers. The first start builds the sidecar, which takes a few
   minutes:

   ```sh
   docker compose config
   docker compose up -d --wait
   docker compose logs warp
   ```

YouTube sees WARP's IPv6 address, which it refuses far less often than the IPv4 one. Your server
needs no IPv6 of its own, but its DNS resolver has to answer with IPv6 addresses. Without them the
sidecar uses IPv4. The log shows the address in use: one with colons is IPv6. `WARP_EXIT=ipv4` in
`.env` selects IPv4.

The `warp` service publishes no ports, and neither of its two ports asks for a password: every
container on the same Compose network can use the proxy and ask for a new address. Keep that network
to sousvide and the sidecar. A named
volume keeps its WARP registration across restarts. sousvide starts once the sidecar reports that
WARP is on. WARP runs in proxy mode, which needs no TUN device and no extra capability: it also works
with `cap_drop: [ALL]`. If the sidecar logs `WARP did not turn on`, check that the server can send
UDP. The client's own log is in the volume, at `/var/lib/cloudflare-warp/cfwarp_service_log.txt`.

The build uses the `main` branch of sousvide's repository. To build a release's sidecar instead, set
`SOUSVIDE_WARP_REF` in `.env` to its tag. Every build installs Cloudflare's newest client, and the
sidecar's log names the version. To build again, for example after an upgrade:

```sh
docker compose build --no-cache warp
docker compose up -d --wait
```

With `network_mode: host` on the `sousvide` service, as in the
[Bonjour](#local-network-announcement-bonjour) setup, the name `warp` does not resolve. Publish the
sidecar's ports on loopback (`ports: ['127.0.0.1:1080:1080', '127.0.0.1:1081:1081']`) and set the two
variables to `http://127.0.0.1:1080` and `http://127.0.0.1:1081/rotate`. Every process on the host
can then use the proxy and ask for a new address. This setup is untested.
