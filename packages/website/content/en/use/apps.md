---
title: Connect apps
description: Use Invidious apps such as Yattee, Clipious and FreeTube with your instance through the opt-in Invidious-compatible API.
---

sousvide has no mobile or TV app of its own yet; native iOS and tvOS apps are planned. Until then,
apps written for [Invidious](https://invidious.io) can use your instance: it can answer the
Invidious API those apps speak, and they stream video through your server just as the web app does.

## Turn on the API

The Invidious-compatible API is off by default. An administrator turns it on with
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` (see
[configuration](../reference/environment-variables.md#invidious-compatible-api)). With the
repository's Compose file, add it under the service's `environment`:

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Then recreate the container, since a plain restart keeps the old environment, wait for it to report
healthy, and check that the API answers:

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

With the API on, `curl` prints a short JSON document with `"branch":"sousvide"`; with it off, it
fails with a 404. With `docker run`, add `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` and recreate the
container the same way.

Before you turn it on, know this:

- **Every byte goes through your server.** Video, captions and thumbnails are relayed for every app,
  just as they are for browsers, so plan for the bandwidth.
- **It follows your access mode.** On a private instance an app has to sign in with a sousvide
  account. On a public one it can browse and play without signing in, within the usual
  [limits](../operate/limits.md).
- **Not every video plays in an app.** Apps need the direct video formats that the Invidious API
  describes. A video that YouTube offers only through SABR, which the web player handles, fails in
  an app with "No playable direct formats"; open it in the browser instead. Live streams can fail
  the same way; when the API returns an HLS URL for one, apps that support HLS play it.

## Set up an app

Use the address you open in a browser, such as `https://sousvide.example.com`.

| App          | Where                                                       | Notes                                                                                                                                          |
| ------------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious, then the instance URL   | On a private instance, add your sousvide username and password (Basic authentication).                                                         |
| Clipious     | Settings, Servers, Add server, then the instance URL        | On a private instance, use Basic authentication with your sousvide username and password; a token sign-in alone can't read a private instance. |
| FreeTube     | Settings, General, API: Backend Invidious, then the URL     | Works with private instances through Basic authentication.                                                                                     |
| Materialious | The Invidious instance in its environment or settings       | Public instances only: it sends credentials only when it reads your account's own data.                                                        |
| LibRedirect  | YouTube service, Invidious, then the URL as custom instance | Sends YouTube links to sousvide's own pages; works with or without the API turned on.                                                          |

## Manage connected apps

When the API is on, **Settings → Security → Connected apps** lists the apps you signed in with a
token, with when each was last used. Revoke one there to sign it out. Tokens also expire after 180
days without use, and changing your password signs out every connected app. Apps that use Basic
authentication send your password with each request instead, so they don't appear in the list;
changing your password signs them out too.

## What works

Apps can search, open channels, playlists, comments and trending, play videos and live streams,
and, when signed in, read and change your subscriptions, playlists and watch history. A few
Invidious features are deliberately not served, such as preferences sync and data export; the
[API reference](../reference/api.md#invidious-compatible-api) lists every endpoint and how it
differs from Invidious.
