---
title: Monitoring
description: Health checks, Prometheus metrics, the Grafana dashboard and fail2ban for failed sign-ins.
---

## Health checks and metrics

`GET /healthz` is the container's liveness check. `GET /readyz` returns 200 when its database,
migrations, upstream circuits and playback token minter are ready, or 503 when degraded.

Set `SOUSVIDE_METRICS_TOKEN` to a private token of at least 32 characters. `GET /metrics` serves Prometheus
text metrics when given `Authorization: Bearer <token>`. Without a token configured, production
returns 404; outside production only direct loopback clients can scrape. Forwarded client headers
are not used for this decision. The same bearer token enables detailed JSON checks on `/readyz`;
without it, readiness returns only a status.

A Prometheus scrape job (replace the target with the app address reachable from Prometheus):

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

Put just the token in the credentials file and restrict its permissions. For a remote HTTPS target,
set `scheme: https` and use its hostname and TLS port. Preserve the application's `job` label with
`honor_labels: true`.

Import [the Grafana dashboard](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json) and load
[the Prometheus alerts](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml) using Prometheus `rule_files`. They
cover requests, proxy streams, cache, upstream circuits, jobs, PO tokens, SQLite and canary checks.

## Failed sign-ins and fail2ban

Each wrong-credential failure (a wrong password on sign-in, password change or account deletion)
logs one line at `warn` (rate-limited and backoff rejections are not logged), with the client IP
found as described under `SOUSVIDE_TRUST_PROXY` (the real address, so list your proxy there) and the
percent-encoded username. The password is never logged:

```
[auth] signin failed ip=203.0.113.7 user=alice
```

A sample fail2ban filter, `/etc/fail2ban/filter.d/sousvide.conf` (point a jail at the container or
service log):

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

A fail2ban jail also needs a log source. For systemd, use the journal backend with a match for your
service; for Docker, forward the container logs to a file and use that file as `logpath`. Choose
`maxretry`, `findtime` and `bantime` for your users. Check matches with `fail2ban-regex` before
enabling the jail. Behind a reverse proxy, enforce bans where real client connections arrive,
usually on the proxy host; a firewall on the app host may see only the proxy's address.
