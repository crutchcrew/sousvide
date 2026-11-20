<p align="center">
  <img src=".github/readme-header.svg" alt="sousvide" width="160">
</p>

<h1 align="center">sousvide</h1>

<p align="center">
  <strong>YouTube, slow-cooked on your own server.</strong>
</p>

<p align="center">
  <a href="https://github.com/crutchcrew/sousvide/releases"><img src="https://img.shields.io/github/v/release/crutchcrew/sousvide" alt="Latest release"></a>
  <a href="https://github.com/crutchcrew/sousvide/pkgs/container/sousvide"><img src="https://img.shields.io/badge/container-ghcr.io%2Fcrutchcrew%2Fsousvide-blue" alt="Container: ghcr.io/crutchcrew/sousvide"></a>
  <a href="https://github.com/crutchcrew/sousvide/actions/workflows/checks.yml"><img src="https://github.com/crutchcrew/sousvide/actions/workflows/checks.yml/badge.svg" alt="Checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-blue" alt="License: AGPL-3.0-only"></a>
  <a href="https://github.com/crutchcrew/sousvide/discussions"><img src="https://img.shields.io/github/discussions/crutchcrew/sousvide" alt="GitHub Discussions"></a>
</p>

<p align="center">
  <a href="https://sousvide.crutchcrew.org"><strong>Website</strong></a>
  ·
  <a href="https://sousvide.crutchcrew.org/docs/getting-started/quick-start/"><strong>Quick start</strong></a>
  ·
  <a href="https://sousvide.crutchcrew.org/docs/"><strong>Documentation</strong></a>
  ·
  <a href="https://sousvide.crutchcrew.org/compare/"><strong>Comparison</strong></a>
</p>

Your subscriptions, your history and your playlists, on a server you control. sousvide is a
self-hosted YouTube front-end for you and the people you invite: your server fetches and streams
every video, so your browser never talks to Google, and everything you do stays in one SQLite file
that belongs to you.

## Why sousvide

- **Private by design.** Every request and every video byte goes through your server. Google sees
  your instance, never your browser, your account or your viewing habits.
- **A feed that's actually yours.** Home shows what you haven't watched yet from the channels you
  follow, mixed with picks based on what you watch and like on your instance. No empty page when
  nothing new is out, and no algorithm tuned for someone else's goals.
- **One instance for the whole household.** Invite family and friends. Everyone gets their own
  account, feed and library, and you decide who gets in.
- **Your data, in one file.** Accounts and libraries live in a single SQLite database. Back it up,
  move it, or take it with you.
- **Moving in takes minutes.** Import subscriptions, playlists and watch history from Google
  Takeout, Invidious, NewPipe or FreeTube, or subscriptions from an OPML file, and your feed is full
  on day one.

## What you get

**Watching**

- Adaptive quality, and live streams you can rewind
- Chapters in the seek bar, captions and a transcript
- Comments, SponsorBlock skipping and an estimated dislike count
- AirPlay and picture-in-picture

**Finding things**

- Search across videos, shorts, live streams, playlists and channels
- Channel pages with their videos, shorts, live streams, playlists and posts
- A page of the latest uploads, in order, and a Live page

**Your library**

- Watch history you can search, likes and Watch Later
- Playlists, and a queue that plays the next video for you
- Hide videos and channels you never want to see again; AI-generated channels stay out of your
  recommendations

**Running it**

- One Docker container for amd64 and arm64, running as a non-root user
- Invite-only by default, with open or closed registration and optional anonymous browsing
- Built-in HTTPS, rate and size limits, health checks, Prometheus metrics and backups
- A documented [API](https://sousvide.crutchcrew.org/docs/reference/api/), and an opt-in
  Invidious-compatible one for apps such as Yattee, Clipious and FreeTube

## Is it for you?

sousvide is a good fit if you're comfortable running a Docker container and want YouTube without
Google watching. Before you start, know this:

- **There is no public instance.** You run your own, for yourself and the people you invite.
- **It's web-first.** It works in any modern browser, on desktop or phone. Native iOS and tvOS
  apps are planned; until then, Invidious apps can connect through the opt-in API.
- **It's pre-1.0.** Expect breaking changes between releases, and read the release notes before you
  upgrade.

Weighing it against Invidious, Piped, FreeTube or NewPipe? See the
[comparison](https://sousvide.crutchcrew.org/compare/).

## Get started

All you need is Docker with the Compose plugin. The
[quick start](https://sousvide.crutchcrew.org/docs/getting-started/quick-start/) takes you from
nothing to a running instance in four steps: get the Compose file, pin a release, start it and
register as the admin.

Prefer to let your coding agent do it? The [Agent Skills](skills/README.md) teach it to deploy,
configure, operate and troubleshoot your instance:

```sh
npx skills add crutchcrew/sousvide
```

## Documentation

The [documentation](https://sousvide.crutchcrew.org/docs/) covers installing with Docker or from
source, reverse proxies, configuration, invites, backups, upgrades, monitoring and troubleshooting.
Every instance also serves the docs for its own version at `/docs`.

## Community

- **Questions and ideas:** [GitHub Discussions](https://github.com/crutchcrew/sousvide/discussions)
- **Bugs and feature requests:** [issues](https://github.com/crutchcrew/sousvide/issues/new/choose)
- **Security issues:** report them privately, as [SECURITY.md](SECURITY.md) describes
- **Want to change sousvide itself?** Start with [CONTRIBUTING.md](CONTRIBUTING.md)

## License

sousvide is free software under the [AGPL-3.0-only](LICENSE) license, provided without warranty. If
you run a modified version for others, the license requires you to offer them its source; the footer
of every instance links to the source of the version it runs. Bundled third-party code and data keep
their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

sousvide is not affiliated with or endorsed by YouTube or Google. We take no responsibility for the
use of sousvide or of instances run by others.
