---
title: sousvide documentation
sidebarLabel: Introduction
description: What sousvide is, what it can do today, and where to start installing, configuring and running it.
---

sousvide is a self-hosted, multi-user YouTube front-end. Your server fetches YouTube metadata and
relays video to the browser, so the browser never contacts Google. Accounts, subscriptions, watch
history and playlists live in one SQLite file you own.

## What it does

- Accounts with sign-in, invites and optional anonymous browsing.
- A home feed of popular unwatched videos from your subscriptions, mixed with recommendations, and
  a feed of recent uploads.
- Channel subscriptions, and imports from Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube and OPML.
- YouTube search, and channel pages with videos, shorts, live streams, playlists and posts.
- Adaptive playback, live streams with a DVR window, chapters, captions and the transcript,
  comments, SponsorBlock, AirPlay and picture-in-picture where the browser supports them.
- Watch history, likes, Watch Later, playlists and a playback queue.
- A documented API, and an opt-in Invidious-compatible API so [existing apps](use/apps.md) can
  connect.
- Docker hosting, database backups, Prometheus metrics and health checks.

It is pre-1.0 and web-first. Breaking changes are possible, and the
[API](reference/api.md) is documented but not versioned yet. The app's interface is in English
only for now; the translated docs keep button and menu names as they appear on screen.
See the [comparison with other front-ends](https://sousvide.crutchcrew.org/compare/).

## How it works

The browser talks only to your sousvide server. The server asks YouTube for video information and
streams, then relays the video segments and thumbnails to the browser. Playback tokens that YouTube
requires are generated on the server. Because every request to Google leaves from your server, its
IP address matters: see [YouTube connectivity](troubleshooting/connectivity.md).

## Where to start

- New here: the [quick start](getting-started/quick-start.md) gets an instance running with Docker
  Compose, and [requirements](getting-started/requirements.md) lists what to plan for.
- Installing: [Docker and Compose](install/docker.md), [from source](install/source.md) or
  [behind a reverse proxy](install/reverse-proxy.md).
- Configuring: [access and accounts](configure/access.md), the checklist for a
  [public instance](configure/public-instance.md) and the
  [environment variables](reference/environment-variables.md).
- Running it: [monitoring](operate/monitoring.md), [backups](operate/backups.md),
  [upgrades](operate/upgrades.md) and [limits](operate/limits.md).
- Using it: [watching](use/watching.md), [subscriptions](use/subscriptions.md),
  [library](use/library.md), [settings](use/settings.md) and [apps](use/apps.md).
- Something broke: [playback](troubleshooting/playback.md) and
  [YouTube connectivity](troubleshooting/connectivity.md) troubleshooting.
- Using an AI assistant: [Agent Skills](ai/skills.md) and [llms.txt](ai/llms-txt.md).

## License and source

sousvide is licensed under [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). An instance must offer its corresponding source
to people using it over the network. The footer's source link provides that offer for the
distributed version. If you modify the application, make the source for your running version
available through that link.
