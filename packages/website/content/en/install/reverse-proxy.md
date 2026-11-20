---
title: Reverse proxies and HTTPS
sidebarLabel: Reverse proxy
description: Set the public URL, terminate TLS and forward the right headers with Caddy, nginx, Traefik or the built-in TLS option.
---

Install sousvide with [Docker or Compose](docker.md) or [from source](source.md), then create the
first admin account while the service is reachable only by you. Choose one of the proxy examples
below, or use [built-in TLS](#built-in-tls). Replace `sousvide.example.com` with your domain, point
its DNS records at the server and allow inbound TCP ports 80 and 443.

## Application settings

Set `SOUSVIDE_PUBLIC_ORIGIN` to the exact browser-facing origin, including the scheme and any non-default
port, without a path or trailing slash:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

This is required behind a reverse proxy. Form posts and API writes are checked against it;
registration and sign-in otherwise fail with 403, "Cross-origin request rejected". Forwarding
headers alone does not replace this setting. Restart or recreate sousvide after changing its
environment.

Set `SOUSVIDE_TRUST_PROXY` to only the proxy's connecting IPs or CIDRs, separated by commas. For a proxy
connecting directly to a source installation over IPv4 loopback, use `SOUSVIDE_TRUST_PROXY=127.0.0.1`.
For a host proxy reaching Docker's published port, the app may see the Docker bridge gateway
instead. Inspect the container's network and use that connecting address.

With Compose, from the installation directory:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

With `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

The Traefik example below gives the proxy a fixed address and trusts only that address. Never use
`0.0.0.0/0` or `::/0`. sousvide trusts `X-Forwarded-For` only from a listed peer, reads the chain
from the right and skips trusted hops. Leaving `SOUSVIDE_TRUST_PROXY` empty behind a proxy makes users
share one IP rate limit, so one visitor can lock everyone out of sign-in.

The proxy must preserve `Host` and send `X-Forwarded-Proto` and `X-Forwarded-For`. Each proxy should
append its immediate peer's address or replace an untrusted incoming chain with that address.
If another proxy or CDN sits in front, configure its trusted addresses at each hop as well.
The examples assume the proxy accepts browser connections directly.

Leave `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` and `SOUSVIDE_HTTP_REDIRECT_PORT` unset when the proxy terminates TLS.
sousvide runs in HTTPS mode when it serves TLS itself or `SOUSVIDE_PUBLIC_ORIGIN` starts with `https:`, so a
proxy that terminates TLS and talks plain HTTP to sousvide still gets it. In HTTPS mode the sign-in
cookies are `Secure` and named `__Host-at` and `__Host-rt`, HSTS is sent unless `SOUSVIDE_HSTS=off`, and
`upgrade-insecure-requests` is added to responses that carry a Content Security Policy. Otherwise
the cookies are named `at` and `rt`, without these protections.
If your proxy already adds HSTS, set `SOUSVIDE_HSTS=off` in sousvide to avoid duplicate headers.
Keep port 7676 private: publish it on loopback for a host proxy, or use a shared Docker network
without publishing it for a container proxy.

## Uploads and video streams

Allow **256 MB** (268,435,456 bytes, or 256 MiB) request bodies on `/api/imports/` for Google
Takeout imports. Allow 3 MiB on `/api/account/avatar` for the 2 MiB avatar file plus framing.
Keep smaller limits elsewhere. These are proxy ceilings; sousvide still enforces its own limits,
including 200 MiB for history, file export and Takeout uploads and smaller limits for other import
formats.

Video responses through `/player/proxy` can stay open for minutes. Use a long upstream read
timeout, such as 300 seconds between reads, and stream responses without buffering the entire
video. Avoid a short timeout on the total response duration; live streams can run much longer.

Do not set the same directive twice when including a shared snippet. Check what the snippet
already contains before adding headers, body limits or timeouts. In nginx, repeating a directive
such as `proxy_read_timeout` in the same configuration scope can prevent startup. A location's
body limit can intentionally override an inherited server limit, as in the example below.

## Response compression

sousvide gzips its own HTML, JSON and text responses when the browser accepts gzip, and leaves
video, images and already-encoded responses alone. Behind a proxy, let one side compress. If your
proxy compresses responses, remove the browser's `Accept-Encoding` header from the request it
forwards to sousvide. sousvide then sends plain bodies and the proxy compresses them once, with
brotli or zstd where it offers them. Forgetting this does not break pages, since proxies skip
responses that already carry `Content-Encoding`, but the work then runs inside sousvide's single
event loop and the proxy's better codecs go unused.

Limit the proxy's compression to text and JSON types so `/player/proxy` video and `/_image`
thumbnails pass through untouched.

- nginx: add `proxy_set_header Accept-Encoding "";` beside the other `proxy_set_header` lines in
  the HTTPS server and enable `gzip on;`, `gzip_vary on;` and a `gzip_types` list of text and JSON
  types. The default `gzip_types` already excludes video and images.
- Caddy: add `header_up -Accept-Encoding` inside `reverse_proxy` and an `encode zstd gzip` directive
  in the site block. `encode` compresses only text-like types by default.
- Traefik: attach a `compress` middleware with `includedcontenttypes` listing `text/html`,
  `text/css`, `application/javascript` and `application/json`, and a `headers` middleware with
  `customrequestheaders.Accept-Encoding=` (an empty value removes the header).

If the proxy does not compress, change nothing: sousvide compresses and the proxy passes the gzip
body through.

## Caddy

This Caddy 2 example runs on the host and reaches sousvide at `127.0.0.1:7676`. Caddy obtains and
renews certificates and redirects HTTP to HTTPS automatically. Save this as `/etc/caddy/Caddyfile`:

```caddyfile
(sousvide_upstream) {
    reverse_proxy 127.0.0.1:7676 {
        transport http {
            read_timeout 300s
        }
    }
}

sousvide.example.com {
    handle /api/imports/* {
        request_body {
            max_size 268435456
        }
        import sousvide_upstream
    }

    handle /api/account/avatar {
        request_body {
            max_size 3145728
        }
        import sousvide_upstream
    }

    handle {
        request_body {
            max_size 1048576
        }
        import sousvide_upstream
    }
}
```

Caddy preserves `Host` and supplies the forwarded headers by default; extra `header_up` directives
are unnecessary here. The shared snippet is imported once per exclusive handler. See Caddy's
[proxy defaults and timeouts](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) and
[request body limits](https://caddyserver.com/docs/caddyfile/directives/request_body).

Validate and reload:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

This site runs on the host and terminates TLS at nginx. Obtain a certificate first, for example
with Certbot's DNS challenge. For HTTP-01, initially enable only the port-80 server below and use
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; create the webroot first.
Enable the HTTPS server after the certificate files exist. Save the site in nginx's included
site directory, inside the `http` context:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sousvide.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 308 https://sousvide.example.com$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name sousvide.example.com;

    ssl_certificate /etc/letsencrypt/live/sousvide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sousvide.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 1m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 300s;
    proxy_buffering off;

    location /api/imports/ {
        client_max_body_size 256m;
        proxy_pass http://127.0.0.1:7676;
    }

    location = /api/account/avatar {
        client_max_body_size 3m;
        proxy_pass http://127.0.0.1:7676;
    }

    location / {
        proxy_pass http://127.0.0.1:7676;
    }
}
```

The [nginx read timeout](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
applies between reads, rather than limiting the stream to five minutes. sousvide supplies HSTS in
this example. Configure Certbot's renewal deploy hook to reload nginx after renewal, then validate
and reload the site:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik with Compose labels

This standalone Compose file replaces the application-only Compose file; it does not overlay it.
Create the first admin account using the [Docker guide](docker.md#create-the-first-admin-account),
then stop that deployment without deleting its data volume. Use its existing volume name below
(`sousvide` for the `docker run` example; usually `<project>_sousvide` for Compose). List volumes
with `docker volume ls`. Create a `.env` beside the new file:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Save this as `compose.yaml`. Change every occurrence of `sousvide.example.com`. The example uses
Traefik v3.6 and a dedicated subnet; choose a different subnet if it overlaps your existing networks.

```yaml
services:
  traefik:
    image: traefik:v3.6
    restart: unless-stopped
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --entrypoints.websecure.address=:443
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=300s
      - --entrypoints.websecure.transport.respondingtimeouts.writetimeout=0s
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:?set ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - certificates:/letsencrypt
    networks:
      proxy:
        ipv4_address: 172.30.76.2

  sousvide:
    image: ghcr.io/crutchcrew/sousvide:${SOUSVIDE_VERSION:?set SOUSVIDE_VERSION}
    restart: unless-stopped
    volumes:
      - sousvide:/data
    environment:
      SOUSVIDE_PUBLIC_ORIGIN: https://sousvide.example.com
      SOUSVIDE_TRUST_PROXY: 172.30.76.2
      SOUSVIDE_ACCESS: private
      SOUSVIDE_REGISTRATION: invite
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=sousvide-proxy
      - traefik.http.services.sousvide.loadbalancer.server.port=7676
      - traefik.http.services.sousvide.loadbalancer.passhostheader=true
      - traefik.http.routers.sousvide.rule=Host(`sousvide.example.com`)
      - traefik.http.routers.sousvide.entrypoints=websecure
      - traefik.http.routers.sousvide.tls.certresolver=letsencrypt
      - traefik.http.routers.sousvide.service=sousvide
      - traefik.http.routers.imports.rule=Host(`sousvide.example.com`) && PathPrefix(`/api/imports/`)
      - traefik.http.routers.imports.entrypoints=websecure
      - traefik.http.routers.imports.tls.certresolver=letsencrypt
      - traefik.http.routers.imports.service=sousvide
      - traefik.http.routers.imports.middlewares=takeout-limit
      - traefik.http.middlewares.takeout-limit.buffering.maxrequestbodybytes=268435456
      - traefik.http.middlewares.takeout-limit.buffering.memrequestbodybytes=1048576
      - traefik.http.routers.avatar.rule=Host(`sousvide.example.com`) && Path(`/api/account/avatar`)
      - traefik.http.routers.avatar.entrypoints=websecure
      - traefik.http.routers.avatar.tls.certresolver=letsencrypt
      - traefik.http.routers.avatar.service=sousvide
      - traefik.http.routers.avatar.middlewares=avatar-limit
      - traefik.http.middlewares.avatar-limit.buffering.maxrequestbodybytes=3145728

networks:
  proxy:
    name: sousvide-proxy
    ipam:
      config:
        - subnet: 172.30.76.0/24

volumes:
  sousvide:
    external: true
    name: ${SOUSVIDE_DATA_VOLUME:?set the existing data volume name}
  certificates:
```

Traefik forwards the host and sets the forwarded headers by default. The more specific upload
routers win over the host-only router. Attach the
[buffering middleware](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
only to uploads: it buffers responses too, which would prevent video streaming on the general
router. Other routes retain sousvide's own smaller body limits. Allow disk space in Traefik for
concurrent buffered uploads. Its
[entrypoint timeouts](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
allow five minutes to read an upload and no total response write deadline, so long videos keep
streaming. Increase `readtimeout` for slower upload connections.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Built-in TLS

sousvide can serve HTTPS directly. Set both `SOUSVIDE_TLS_CERT_PATH` and `SOUSVIDE_TLS_KEY_PATH` to PEM files readable
by its runtime user. This example uses existing certificates and exposes a separate HTTP redirect
listener. Set `SOUSVIDE_VERSION` to your chosen release and stop and remove the running container,
preserving its data volume. The example mounts the `sousvide` volume of the
[`docker run` guide](docker.md#using-docker-run); after a Compose install the volume is usually
`<project>_sousvide` (list them with `docker volume ls`), so put that name in both
`-v sousvide:/data` options. A wrong volume, or one whose instance never got its first admin,
would let the next person to sign up become admin, so the command first checks, read-only, that
the volume's database has an admin account, and stops if it doesn't. Check that your existing account signs in right
after it starts.

```sh
docker run --rm --entrypoint bun -v sousvide:/data "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION" -e \
  'import { Database } from "bun:sqlite"; const db = new Database("/data/sousvide.db", { readonly: true }); if (!db.query("SELECT 1 FROM users WHERE role = ?").get("admin")) { console.error("No admin account on this volume: not starting."); process.exit(1) }' \
  && docker run -d \
  --name sousvide \
  --restart unless-stopped \
  -p 443:7676 -p 80:8080 \
  -v sousvide:/data \
  -v /etc/sousvide-certs:/certs:ro \
  -e SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com \
  -e SOUSVIDE_TLS_CERT_PATH=/certs/fullchain.pem \
  -e SOUSVIDE_TLS_KEY_PATH=/certs/privkey.pem \
  -e SOUSVIDE_HTTP_REDIRECT_PORT=8080 \
  -e SOUSVIDE_ACCESS=private \
  -e SOUSVIDE_REGISTRATION=invite \
  "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
```

The HTTP listener sends a 308 redirect to `SOUSVIDE_PUBLIC_ORIGIN`, which must use `https:`. The image's
healthcheck handles TLS. Leave `SOUSVIDE_TRUST_PROXY` empty when clients connect directly.

The image's user is normally UID 100, GID 101; check your release with
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Copy renewed
certificates into a dedicated directory readable by that user, rather than mounting Certbot's
symlinks without their targets:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Run these commands in Certbot's deploy hook after renewal. Certificate hot reload is unavailable;
a restart is required. Missing or unreadable certificate files stop startup. For a source install,
use the service user's ownership and restart its systemd service instead.

## Running on the internet

- Register the first admin before exposing the instance, even with registration closed.
- Keep `SOUSVIDE_ACCESS=private` unless you intend to allow anonymous use. Public playback uses
  your server's IP and bandwidth; anonymous requests and streams still have application budgets.
- Prefer `SOUSVIDE_REGISTRATION=invite`. Create invites with the
  [admin CLI](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  with Compose, `docker exec sousvide sousvide-admin create-invite` after `docker run`, or
  `bun run admin -- create-invite` from `packages/app` for a source install.
- Set the exact HTTPS `SOUSVIDE_PUBLIC_ORIGIN` and trust only the connecting proxies.
- Set `SOUSVIDE_METRICS_TOKEN` to at least 32 characters if you need metrics, or block `/metrics` at the
  proxy. In production, `/metrics` returns 404 without a token.
- Keep the data volume and backups private. The `auth-secret` in `SOUSVIDE_DATA_DIR` can be used to forge
  sessions; database backups do not include it. Run the image as its default non-root user.

To rotate signing keys, put the new key first in comma-separated `SOUSVIDE_AUTH_SECRETS` (each key must be
at least 32 characters), restart, and retain the old key for at least 6 hours to avoid interrupting
playback (10 minutes is enough only for sign-in sessions), or 72 hours if unused invites must stay
valid (see [access](../configure/access.md#invites-and-the-admin-cli)), before removing it and
restarting again.

See [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) for vulnerability reporting.

## Verify the deployment

The examples need validation on your host with its certificates, network and proxy version. Run
the relevant configuration check above, then:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

Expect HTTPS to return 200 with `Strict-Transport-Security`, and HTTP to redirect to HTTPS. Sign in
once to check form posts; a cross-origin 403 usually means `SOUSVIDE_PUBLIC_ORIGIN` differs from the browser
origin. Import a Takeout file and play a video for more than five minutes. A proxy-generated 413
points to its body limit; an application rejection can reflect sousvide's smaller import limit.
If playback stops at a fixed interval, check every proxy's response and upstream read timeouts.
