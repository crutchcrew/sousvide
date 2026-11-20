---
title: Upgrades
description: Back up, update the image or checkout, and roll back if an upgrade fails.
---

## Before you upgrade

Read the target release's notes on the [GitHub Releases page](https://github.com/crutchcrew/sousvide/releases) and take a consistent backup of data, keys and configuration first.
Record the version you run now (see below). Before v1, a release may change the schema in ways that require a
fresh database and re-importing Takeout; do not assume every release supports an in-place upgrade.

### Check the running version

- `GET /healthz` answers `ok v<version>`.
- The source link in the page footer reads "Release v<version> and source code". Signed-in users find it at the bottom of the sidebar.
- For the image tag, run `docker compose images sousvide` or `docker inspect --format '{{.Config.Image}}' sousvide`.

## Upgrade

For Compose, update `SOUSVIDE_VERSION` in the root `.env` to the chosen release tag without `v`,
then:

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

Migrations run at startup. With
`docker run`, pull `ghcr.io/crutchcrew/sousvide:<version>`, stop and remove the old container, then
recreate it with the same volume and environment using the [Docker guide](../install/docker.md). Do not remove
the data volume. From source, check out the release, install with the pinned Bun version, rebuild,
and restart using the [source guide](../install/source.md).

## Verify

1. Wait for the container to report `healthy`: `docker compose ps sousvide` with Compose, or
   `docker inspect --format '{{.State.Health.Status}}' sousvide` with `docker run`.
2. Check `curl --fail http://localhost:7676/healthz` shows the new version, and `curl --fail http://localhost:7676/readyz` returns 200.
3. Read the start-up logs for errors, then sign in and open your subscriptions and history.

## Roll back

If an upgrade fails after changing the database, restore the pre-upgrade backup (see [restore](backups.md#restore)) and set `SOUSVIDE_VERSION`
back to the previous tag before starting it. Running an older image against a migrated database is not a reliable rollback.
