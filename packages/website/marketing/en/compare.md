---
title: Comparison with other YouTube front-ends
description: How sousvide differs from Invidious, Piped, FreeTube, NewPipe, Grayjay and Materialious.
---

Last updated: 2026-11-21, for the sousvide column and the text about sousvide. The other projects'
entries were last checked on 2026-10-04. They are based on each project's own README and
documentation at the URLs listed in Sources. Rows we could not check for most projects are left
out; a detail that could not be verified is marked _unverified_.

## Side by side

|                         | sousvide                                                                                                           | Invidious                                                                         | Piped                                                                  | FreeTube                                | NewPipe                     | Grayjay                                        | Materialious                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------- | --------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| **Model**               | Self-hosted server (web)                                                                                           | Self-hosted server or public instances (web)                                      | Self-hosted server or public instances (web)                           | Desktop app (Win/macOS/Linux)           | Mobile app (Android)        | Desktop + mobile app (Win/macOS/Linux/Android) | Self-hosted server (web, Android, Android TV, desktop) |
| **Multi-user**          | Yes                                                                                                                | Yes                                                                               | Yes                                                                    | Local profiles                          | Single-user                 | Single-user                                    | Optional (E2E-encrypted sync)                          |
| **Import**              | Subscriptions, playlists and history from Google Takeout, Invidious, NewPipe and FreeTube; subscriptions from OPML | Import from YouTube, NewPipe, FreeTube                                            | Subscriptions from Takeout, NewPipe, FreeTube and Invidious; playlists | Import from YouTube, Invidious, NewPipe | Import from NewPipe backups | _Unverified_                                   | Import/export subscriptions                            |
| **Subscriptions**       | Yes                                                                                                                | Yes                                                                               | Yes                                                                    | Yes (local)                             | Yes (local)                 | Yes (multi-platform)                           | Yes                                                    |
| **History**             | Yes (server-side)                                                                                                  | Yes                                                                               | In the browser (off by default)                                        | Yes (local)                             | Yes (local)                 | Yes (local)                                    | Yes (synced)                                           |
| **Watch Later / Likes** | Yes                                                                                                                | Playlists                                                                         | Playlists                                                              | Playlists                               | Local playlists             | Playlists                                      | Playlists                                              |
| **Home feed**           | Popular unwatched from subscriptions, mixed with recommendations                                                   | Subscription feed, popular/trending                                               | Subscription feed, trending                                            | Subscription feed, trending             | Subscription feed, trending | Multi-source feed                              | Subscription feed                                      |
| **Player**              | Shaka 5, adaptive DASH/SABR, server-side PO tokens                                                                 | HTML5; companion (youtube.js) for stream URLs                                     | HTML5; backend (NewPipeExtractor)                                      | Built-in extractor or Invidious API     | Custom (ExoPlayer-based)    | Native (ExoPlayer on Android)                  | HTML5 via Invidious or local fallback                  |
| **Mobile / TV clients** | Web; Invidious clients such as Yattee and Clipious through the opt-in API (planned: iOS, tvOS)                     | Web; Yattee (iOS/tvOS/macOS) and Materialious (Android TV) as third-party clients | Web (PWA); LibreTube (Android)                                         | Desktop only                            | Android only                | Android, desktop                               | Web, Android, Android TV, desktop                      |
| **Public API**          | Native API, documented; opt-in Invidious-compatible API                                                            | REST/JSON, documented                                                             | JSON API                                                               | None                                    | NewPipe Extractor library   | Plugin system (JavaScript sources)             | None documented                                        |
| **License**             | AGPL-3.0                                                                                                           | AGPL-3.0                                                                          | AGPL-3.0                                                               | AGPL-3.0                                | GPL-3.0                     | Source First 1.1 (non-FOSS)                    | AGPL-3.0                                               |
| **Latest release**      | Pre-1.0                                                                                                            | v2.20260804.1 (Aug 2026)                                                          | Active commits (Sep 2026)                                              | v0.25.3-beta (Aug 2026)                 | v0.29.1 (Aug 2026)          | Build 391 (Jul 2026)                           | v1.18.8 (Oct 2026)                                     |

## Key differences

In short: a modern interface, a full feature set and settings each person can tune. The player
handles adaptive quality, chapters, captions, SponsorBlock and picture-in-picture, and every account
sets its own preferred quality, SponsorBlock categories, recommendations and hidden channels.

### Recommendations ranked on your server

Your home feed shows what you haven't watched yet from your subscriptions, mixed with picks from
YouTube's related videos. Your server ranks those picks by your recent watches, likes and
subscriptions. Invidious opens on popular or trending videos, and Piped on trending; both also
offer a plain chronological subscription feed. sousvide keeps one too, on its own page.

### One container, one file

sousvide runs as one container and keeps accounts, subscriptions, history and playlists in one
SQLite file you can back up or move. A production Invidious runs three containers: Invidious,
PostgreSQL and the invidious-companion service it needs for playback. Piped's official setup runs
five to eight containers, including PostgreSQL, a proxy and the frontend, on three hostnames.

### Private and invite-only

A new instance requires sign-in. The first account becomes the admin without an invite; after that,
accounts come from invites you create. You can make the instance public or open registration later.
Invidious and Piped can turn registration off, but have no invite-only or private mode.

### Library and blocklist

sousvide gives you watch history you can search, likes, Watch Later and a playback queue, plus a
way to hide the channels and videos you never want to see. Invidious keeps history on the server but can't search
it; Piped keeps it in the browser and has it off by default. Neither has likes, Watch Later or a
channel blocklist.

### Trade-offs

- **sousvide is pre-1.0**: expect breaking changes, and no stable API before 1.0.
- **No mobile app of its own**: sousvide is web-first. Native iOS and tvOS clients are planned
  but not available. NewPipe, Grayjay, and Yattee (a native client for Apple platforms) serve mobile
  and TV users now. Until sousvide has its own, an instance with the Invidious-compatible API turned
  on works with apps written for Invidious, such as Yattee and Clipious.
- **No project-hosted instance**: sousvide is self-hosted only. Invidious and Piped offer dozens of public
  instances.
- **Ecosystem**: Invidious has a mature API used by third-party apps (Yattee, Materialious,
  LibRedirect). sousvide's native API, the one its web app uses, is
  [documented](/docs/reference/api) but not versioned yet,
  and may change before 1.0. Its Invidious-compatible API is opt-in
  (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) and covers the endpoints those apps use, not all of Invidious: Yattee,
  Clipious and FreeTube can use an instance (Materialious too, on a public one). LibRedirect can
  send YouTube links to an instance with or without it.

### What the table leaves out

The table has no rows for features we did not check in the other projects. On the watch page,
sousvide also has chapters, captions and a transcript, comments to read, SponsorBlock segments with
a skip button, and an estimated dislike count from Return YouTube Dislike; see
[watching videos](/docs/use/watching). Live streams play with up to 12 hours of rewind, and shorts
have their own channel tab and search filter.

### Yattee and Materialious

**Yattee** is a native iOS/tvOS/macOS player. It has no column of its own; it is mentioned because
it fills Apple-platform gaps that neither Invidious nor Piped cover alone. This note describes the
current Yattee 2 beta (2.0.0-beta.270, Aug 2026, via TestFlight) rather than the last stable release
(v1.5.1, Jan 2024). Yattee 2 still works with Invidious and Piped instances (its beta release notes
fix Invidious search and captions and Piped streams), and adds Yattee Server, a self-hosted backend
built on yt-dlp that supports 1000+ sites.

**Materialious** is a Material Design front-end for Invidious with its own optional account system,
Android TV support, and active releases (v1.18.8, Oct 2026). It is included because it adds native
apps on several platforms and E2E-encrypted sync on top of an Invidious backend.

## Why we built sousvide

There are plenty of YouTube front-ends, and we've used most of them. We built another one because:

1. **None of them has the feature set we wanted.** We wanted one self-hosted server the whole
   household shares, with personal accounts, imported YouTube history, a home feed that is more
   than a chronological list, and playback where the browser never contacts Google. Each option
   below covers part of that; none covers all of it.
2. **Even the newest options feel dated.** Their interfaces, playback and deployment lag behind
   what current web standards and today's YouTube allow. sousvide uses adaptive DASH and SABR with
   live DVR, handles PO tokens on the server, renders its pages on the server, and ships as one
   container with one SQLite file.
3. **Building good software got cheaper.** Modern development tools let one experienced
   engineer build a complete, well-tested product, and keep it opinionated: one clear direction instead of every option for everyone.
4. **We use it every day.** sousvide runs on our own server. What annoys us gets fixed, and features
   earn their place by being used.
5. **Nothing else to run.** One process and one database file, with no external database,
   cache or queue beside it.

sousvide is young: pre-1.0, and no mobile app yet.

## Sources

All accessed 2026-10-04, except the Invidious and Piped deployment, feed, import, history and
access details, which were checked against their source code on 2026-11-21. The statements about
sousvide come from its own code and
[API reference](/docs/reference/api), as of 2026-11-21.

- [Invidious README](https://github.com/iv-org/invidious)
- [Invidious API docs](https://docs.invidious.io/api/)
- [invidious-companion README](https://github.com/iv-org/invidious-companion)
- [Piped README](https://github.com/TeamPiped/Piped)
- [Invidious installation](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Invidious configuration](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Piped Docker templates](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Piped self-hosting](https://docs.piped.video/docs/self-hosting/)
- [FreeTube README](https://github.com/FreeTubeApp/FreeTube)
- [NewPipe README](https://github.com/TeamNewPipe/NewPipe)
- [Grayjay Android README](https://github.com/futo-org/grayjay-android) (read-only mirror)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (read-only mirror)
- [Grayjay license](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [Materialious README](https://github.com/Materialious/Materialious)
- [Yattee README](https://github.com/yattee/yattee)
- [Yattee releases](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
