---
title: Requirements
description: CPU, memory, disk, architecture, runtime and network needs for running an instance.
---

A small household needs 2 CPU cores, 1 GB of RAM and about 1 GB of disk per user. Run it with Docker
on a Linux host (`amd64` or `arm64`) that has outbound IPv4 HTTPS to YouTube and its media hosts.
The details and the reasoning follow.

- **CPU:** start with two CPU cores for a small household. Videos are relayed without transcoding;
  imports, metadata refreshes and image processing still use CPU. This is a planning estimate,
  not a measured minimum.
- **RAM:** allow 1 GB for a small instance, and 2 GB or more when building from source or doing large
  imports. Metadata is cached in memory, so usage grows with activity. These are starting estimates;
  monitor your workload before increasing the number of users.
- **Disk:** allow 1 GB of application data per user as a starting budget, plus room for the image or
  source checkout and dependencies. This assumes about 10,000 distinct videos per user: roughly
  1 KB each for shared video/channel metadata and indexes, roughly 200 bytes per playlist entry,
  and another 50 MB for descriptions, watch-page JSON, avatars and feed events. That gives about
  60–70 MB of live data. Budgeting for the live database, WAL, up to 11 retained daily/weekly
  backup copies and temporary work rounds this to about 1 GB. This estimate comes from the
  [database schema](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) and
  [backup retention](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts), not a benchmark. Shared videos
  reduce the total; long descriptions, large imports and many subscriptions increase it. Add up to
  512 MiB per instance for the thumbnail cache in the data directory; its size and place are
  settings (`SOUSVIDE_IMAGE_CACHE_BYTES`, `SOUSVIDE_IMAGE_CACHE_DIR`, see
  [configuration](../reference/environment-variables.md)).
- **Architecture:** the release workflow publishes Linux images for `amd64` and `arm64`. Use a
  Docker host that can run Linux containers on one of those architectures. Source builds also
  need a platform supported by Bun and the project's native dependencies.
- **Runtime:** containers include Bun. Source builds use **Bun 1.4.5**, as pinned in
  [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Git is needed to clone the source. Docker installations
  need Docker Engine and, for Compose, the Docker Compose plugin.
- **Network:** working DNS and outbound HTTPS (TCP 443) to YouTube and its media hosts are required.
  Allow `youtube.com` and its subdomains, `*.googlevideo.com` (including
  `manifest.googlevideo.com`), and image hosts such as `i.ytimg.com`, `*.ggpht.com` and
  `yt3.googleusercontent.com`.
  Playback token generation also uses Google endpoints such as `www.google.com` and
  `jnn-pa.googleapis.com`. Media hostnames vary; allowing only one observed media hostname will
  break other videos. Allow enough bandwidth for every concurrent stream: the server receives
  each stream from YouTube and sends it to the viewer.

Video segments and proxied thumbnails are streamed rather than saved as a video archive. The disk
budget covers metadata, user data and backups; it does not grow by the size of every watched video.
Keep the data directory private: it also contains the generated `auth-secret` signing key.
