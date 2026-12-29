---
title: Endpoints
description: The health, metrics, documentation and llms.txt endpoints an instance exposes, and who can reach them.
---

These endpoints are meant for operators, monitoring and tools. They are not a stable public API.

| Path                          | Purpose                                               | Access                                                             |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| `/healthz`                    | Liveness check used by the container healthcheck      | Always open, even in private mode                                  |
| `/readyz`                     | Readiness check                                       | Always open; details with the metrics token                        |
| `/metrics`                    | Prometheus metrics                                    | Bearer `SOUSVIDE_METRICS_TOKEN`; 404 without a token in production |
| `/docs`                       | The documentation for the version the instance runs   | Admins; everyone with `SOUSVIDE_PUBLIC_DOCS=true`                  |
| `/docs/<page>.md`             | One documentation page as Markdown                    | Same as `/docs`                                                    |
| `/llms.txt`, `/llms-full.txt` | Documentation index and full text for language models | Same as `/docs`                                                    |

## /healthz

`GET /healthz` returns `200` with `ok v<version>` when the database is reachable, and `503` with
`error v<version>` otherwise. The Docker image checks it every 30 seconds.

## /readyz

`GET /readyz` returns `200` when the database, migrations, upstream circuits and playback token
minter are ready, or `503` when any is degraded. Without a token the body is only `ok` or
`degraded`. With `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>` it returns JSON with `status` and a
`checks` object (`database`, `migrations`, `upstreams`, `minter`). Responses are never cached.

## /metrics

`GET /metrics` serves Prometheus text metrics. With `SOUSVIDE_METRICS_TOKEN` set, send
`Authorization: Bearer <token>`. Without a token, production returns `404`; outside production only
direct loopback requests without forwarding headers can scrape. See
[monitoring](../operate/monitoring.md) for a scrape job, the Grafana dashboard and alerts.

## /docs

Every instance serves the documentation for the version it runs at `/docs`. The pages are bundled
at build time, so they always match the running version.

- Administrators can always open `/docs`.
- With `SOUSVIDE_PUBLIC_DOCS=true`, everyone can, including signed-out visitors and instances in private
  access mode.
- Otherwise, signed-out visitors are redirected to sign in (the Markdown, search and `llms` files
  answer 401 instead), and signed-in users who are not admins get a 404. This holds in public access
  mode too.

Add `.md` to a page's path to get its Markdown source, for example `/docs/install/docker.md`. An
instance serves its documentation in the interface language, and in English where a page has no
translation.

## /llms.txt and /llms-full.txt

`/llms.txt` lists the documentation pages with a one-line description each. `/llms-full.txt` holds
every page in one file. Both follow the [llms.txt](https://llmstxt.org/) convention and have the
same access rules as `/docs`. See [llms.txt](../ai/llms-txt.md).
