---
title: Quick start
description: Start an instance with Docker Compose, create the first admin account and find the next steps.
---

There is no public instance: you run your own. This page uses Docker Compose. For `docker run`, a
source build or a service on the internet, follow the links at the end.

## Before you start

Install Docker with the Compose plugin. See [requirements](requirements.md) for CPU, memory, disk and
network needs. Choose a version on the
[GitHub Releases page](https://github.com/crutchcrew/sousvide/releases) and use its tag without the
leading `v`. Pin an explicit version so a restart does not silently select a new release; the
[image tags](../install/docker.md) include `latest` for the newest stable release and `nightly` for
the newest build of `main`.

## Start the instance

1. Download the release's `compose.yaml` into a new directory:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Create a `.env` file beside it:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Start it and check that it is healthy:

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   The first start creates the database and applies migrations. The port is bound to `127.0.0.1`
   until you set `SOUSVIDE_BIND_IP`.

4. Open <http://localhost:7676> and register. On an empty instance the first account becomes the
   admin, without an invite and in every registration mode.

Do this while only you can reach the service. On a remote host, use the SSH tunnel in
[Docker and Compose](../install/docker.md#create-the-first-admin-account).

## Next steps

- Create invites for other people: see [access and accounts](../configure/access.md).
- Bring your data over: see [subscriptions](../use/subscriptions.md#import-your-data).
- Put the instance behind HTTPS: see [reverse proxies and HTTPS](../install/reverse-proxy.md), then
  the [public instance checklist](../configure/public-instance.md).
- Set up [backups](../operate/backups.md) and [monitoring](../operate/monitoring.md).
- Have an AI assistant do the setup with the [Agent Skills](../ai/skills.md).
