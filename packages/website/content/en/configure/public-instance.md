---
title: Public instance checklist
sidebarLabel: Public instance
description: What to set and check before an instance is reachable from the internet.
---

Work through this list before exposing an instance. Each item links to the page with the details.

## Before it is reachable

1. **Create the first admin.** The first account on an empty instance becomes the admin, even when
   registration is closed. Register while only you can reach the service. See
   [access and accounts](access.md#registration-and-the-first-admin).
2. **Choose the access mode.** `SOUSVIDE_ACCESS=private` (the default) requires sign-in. Use
   `public` only if you intend to serve anonymous visitors: public playback relays video through
   your server's IP and bandwidth. See [access modes](access.md#access-modes).
3. **Choose the registration mode.** Prefer `SOUSVIDE_REGISTRATION=invite` (the default). Create
   invites with the [admin CLI](../reference/admin-cli.md#create-invite).
4. **Use HTTPS.** Terminate TLS in a reverse proxy or with the built-in TLS options. See
   [reverse proxies and HTTPS](../install/reverse-proxy.md).
5. **Set the public URL.** Set `SOUSVIDE_PUBLIC_ORIGIN` to the exact HTTPS URL browsers use, without a path or
   trailing slash. Form posts are checked against it.
6. **Trust only your proxy.** Set `SOUSVIDE_TRUST_PROXY` to the proxy's connecting IPs or CIDRs and forward
   `Host`, `X-Forwarded-Proto` and `X-Forwarded-For`. Rate limits use the client IP found this way.
   See [public URL, proxies and HTTPS](../reference/environment-variables.md#public-url-proxies-and-https).
7. **Check HSTS.** The server sends `Strict-Transport-Security` on HTTPS by default
   (`SOUSVIDE_HSTS=on`, one year). Set `SOUSVIDE_HSTS=off` if your proxy already sends it, and
   `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` only when every subdomain uses HTTPS.

## Limits and bandwidth

Rate limits and per-day relay budgets apply to every instance. Review them against your bandwidth:
`SOUSVIDE_PROXY_DAILY_BYTES` sets the relayed video bytes per user, or per IP when signed out, per UTC day.
See [rate and size limits](../operate/limits.md). To ban abusive sign-in attempts, use the
[fail2ban filter](../operate/monitoring.md#failed-sign-ins-and-fail2ban).

## Secrets and data

- Keep the data volume and backups private. The generated `auth-secret` in `SOUSVIDE_DATA_DIR` can be used
  to forge sessions, and database backups do not include it.
- Run the image as its default non-root user.
- To rotate signing keys, see [running on the internet](../install/reverse-proxy.md#running-on-the-internet).
- Set `SOUSVIDE_METRICS_TOKEN` (at least 32 characters) if you need metrics, or block `/metrics` at the proxy.
  Without a token, `/metrics` returns 404 in production. See [monitoring](../operate/monitoring.md).

## Documentation on the instance

Each instance serves its own documentation at `/docs`. By default it is available to administrators.
Set `SOUSVIDE_PUBLIC_DOCS=true` to make it available to everyone, including signed-out visitors, even on a
private instance. This is independent of `SOUSVIDE_ACCESS`; the rest of the instance stays gated. See
[access and accounts](access.md#documentation-access) and [endpoints](../reference/endpoints.md#docs).

## After it is up

- Run the checks in [verify the deployment](../install/reverse-proxy.md#verify-the-deployment).
- Set up [backups](../operate/backups.md) and test a restore.
- Read [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) to know how to
  report vulnerabilities.
