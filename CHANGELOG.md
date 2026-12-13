# Changelog

All notable changes to sousvide are documented here.
This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- An optional outbound proxy for YouTube. `SOUSVIDE_YOUTUBE_PROXY` sends every Google and YouTube
  request through an HTTP CONNECT proxy, and `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` asks it for a new
  address after a bot check and retries once. `compose.yaml` has a Cloudflare WARP sidecar
  (`ghcr.io/crutchcrew/sousvide-warp`) for both, commented out; you accept Cloudflare's terms with
  `WARP_ACCEPT_TOS=yes`. Nothing changes unless you turn it on. It also keeps your server's address
  from Google.

## [0.1.2]

Safer nightly backups, captions you can move, and clearer API errors.

### Added

- Captions can be dragged anywhere within the picture, with the mouse or a finger. The place is
  kept while the player is open, and the default is still bottom centre.

### Changed

- Caption text is sized to the picture's height, so it no longer gets bigger than a letterboxed
  picture.
- The cursor hides over the video when the player controls fade, and comes back when the mouse
  moves.
- API validation errors say what was expected (`rating must be 0, 1 or -1`) and no longer echo
  the rejected value. A client that matches on the message text may need updating.
- The docs and site no longer list Clipious, which is archived upstream.
- The AiSList channel list is refreshed.

### Fixed

- **Backups:** a nightly backup that fails its integrity check, or has rows the app won't start
  on (`foreign_key_check`), is discarded instead of taking a retention slot from a good copy.
  While the live database has such rows, each backup fails and its log line names them; older
  backups are kept.
- **Backups:** rotation no longer deletes copies you named yourself, such as
  `manual-sousvide-<timestamp>.db`.
- **Backups:** the backup guide's commands for source installs back up the configured database
  and refuse a missing one. Before, they could copy an empty database that passed its check.
- Failed `db-maintenance`, `session-sweep` and `feed-events-prune` runs count as failures, so
  `job_failures_total` rises and the `SousvideJobFailing` alert can fire.
- The image cache only cleans up and evicts files it wrote, not other files in its directory.

## [0.1.1]

Fixes for the home feed and channel pages, and a newer player.

### Changed

- The player runs on Shaka Player 5.3.8 (`@crutchcrew/shaka`), with sousvide's segment-prefetch
  fix carried over.

### Fixed

- A channel's Shorts tab shows each Short's view count again instead of 0, after YouTube moved
  where it sends the count.
- On the home feed, the views icon stays inline after each video's view count instead of showing
  large on its own line.

## [0.1.0]

The first release from the public repository. sousvide is now safe to run on the internet.

### Added

- **Access and accounts:** private or public instances, invite-only, open or closed registration,
  an admin CLI (`sousvide-admin` in the image), rotating sessions, rate and size limits, built-in
  HTTPS with HSTS, and a security policy.
- **Welcome:** after sign-up, a short flow sets your display name and picture, imports your data
  and picks playback and recommendation defaults. Every step can be skipped.
- **Home and library:** a home feed of unwatched videos from your subscriptions, mixed with
  recommendations, a Live page for your subscriptions' streams, Watch Later, playlists, a playback
  queue with autoplay, likes, a searchable history, Mark as watched, and hidden videos and channels.
- **Imports:** Google Takeout history, subscriptions and playlists, plus Invidious, NewPipe,
  FreeTube and OPML exports. The server recognizes the file's format.
- **Watching:** adaptive DASH/SABR playback, live streams with DVR, AirPlay, picture-in-picture,
  upcoming and members-only states, chapters, preview thumbnails while scrubbing, and touch
  controls on phones.
- **Captions and transcript:** captions in the player, and the video's transcript from the More
  menu.
- **Comments:** the watch page shows a video's comments and their replies, to read.
- **SponsorBlock:** flagged segments show on the seek bar with a skip button, per category. The
  server does the lookup; `SOUSVIDE_SPONSORBLOCK_URL` points it at another server or turns it off.
- **Dislike counts:** an estimate from Return YouTube Dislike, looked up by the server. A user
  setting or `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` turns it off.
- **AI filter:** channels on the community AiSList of AI-generated content stay out of
  recommendations. Each user can turn that off, and `SOUSVIDE_ENABLE_AISLIST` turns it off for the instance.
- **Browsing:** search results for videos, channels and playlists; channel pages with every tab
  the channel has (videos, live, shorts, playlists, podcasts, releases, shows, courses and
  community posts), a search within the channel and an about section.
- **Sharing:** watch pages and public playlists get link previews.
- **Design:** a new interface in light and dark, at phone, tablet and desktop sizes.
- **API:** a [documented native API](https://sousvide.crutchcrew.org/docs/reference/api/), the one the web app uses; an app signs in for a
  bearer token. It isn't versioned yet and may change before 1.0.
- **Invidious-compatible API:** opt-in with `SOUSVIDE_ENABLE_INVIDIOUS_API=on`, so Yattee, Clipious and
  FreeTube can use an instance (Materialious too, on a public one). A token you grant an app on
  `/authorize_token` is revoked in Settings.
- **Redirects:** YouTube-style addresses (`/watch`, `/channel`, `/results` and others) open the
  matching page, so LibRedirect can send YouTube links to an instance.
- **Device pairing, for apps to come:** the server can sign in a TV without a password typed on
  it. The TV shows a code and a QR, a phone that is signed in confirms it on the instance's `/pair`
  page, and the TV gets its own session. No app that uses it is public yet.
- **Self-hosting:** a Compose file, an installation guide (Docker, source, reverse proxies with
  Caddy, nginx and Traefik, configuration, access, backups and upgrades), Prometheus metrics with a
  Grafana dashboard, and multi-arch images (amd64, arm64).
- **Documentation:** each instance serves its own documentation at `/docs` (`SOUSVIDE_PUBLIC_DOCS` opens it
  to visitors), with `llms.txt`, and Agent Skills let a coding agent deploy and run an instance.

### Changed

- Licensed like Invidious: AGPL-3.0 with a single license notice, no per-file headers and
  no CLA. The footer links the running version's source and says sousvide isn't affiliated with
  YouTube or Google.
- **Every setting is named `SOUSVIDE_*`**, for example `PUBLIC_ORIGIN` is now `SOUSVIDE_PUBLIC_ORIGIN`
  and `PORT` is `SOUSVIDE_PORT`. Rename them in your `.env` or Compose file before upgrading: an
  instance that still sets an old name stops at startup and lists the new names.
- The database migrations from before October 2026 are squashed into one baseline
  (`20261004121830_init`); databases created by earlier builds keep working.
- Releases come from `crutchcrew/sousvide`: `vX.Y.Z` tags publish `X.Y.Z`, `X.Y` and `latest`, and
  every commit to `main` becomes a nightly prerelease, `vX.Y.Z-nightly.N`, published as that version
  and as `nightly`.

### Fixed

- Backups now catch up after restarts instead of waiting a full day after each start.
- Copying a YouTube playlist into your own playlists works again; it had failed with "no copyable
  videos" since YouTube changed how it lists a playlist's videos.

## 0.0.1 — 2026-09-26

The first alpha release, built before this repository was public. Suitable for trusted networks
(home server, VPN, LAN).

### Added

**Foundations**

- SQLite schema with WAL mode, Drizzle ORM, and a migration runner.
- Session-based auth (username/password, 30-day cookie, CSRF check).
- Shared route helpers, card model, and CI.
- AGPL-3.0-or-later license headers across the codebase.

**Authentication**

- Register and sign-in pages.

**YouTube data layer**

- In-memory TTL cache for channels, videos, search, and feed data.
- Background refresh jobs: subscription videos and home-feed candidates.

**Library**

- Built-in playlists: Watch Later, Liked Videos, History.
- Google Takeout history import (YouTube watch-history JSON).

**Browse**

- Search results page with pagination.
- Channel page with Videos, Live, and Playlists tabs.
- Watch page: player (adaptive DASH/SABR), related videos, like and subscribe
  buttons.
- Playlist page.

**Home feed**

- Home feed: popular unwatched videos from subscriptions, personalised by
  watch history.
- Subscriptions feed: latest 60 videos from subscribed channels.
- History feed.

**Settings**

- Account settings: display name, password change, account deletion.

**Hardening**

- Security headers: `frame-ancestors 'none'`, `Cross-Origin-Opener-Policy`,
  `Cross-Origin-Resource-Policy` on proxy and image routes.
- Container image (multi-arch `linux/amd64` + `linux/arm64`) published to
  `ghcr.io/crutchcrew/sousvide`.
- `GET /healthz` liveness endpoint.
- GitHub Actions release workflow: builds and pushes the image on a `v*` tag.

### Known gaps (Stage 2)

- No rate limiting, no proxy lockdown, no request-size limit on imports — run
  on a trusted network only (see README).
- Open registration: any visitor can create an account.
- No avatar uploads, no shorts feed, no comments.
- No persistent cache across restarts (data refetches from YouTube on cold
  start); nightly backups are planned after the server hardening changes merge.

[0.1.2]: https://github.com/crutchcrew/sousvide/releases/tag/v0.1.2
[0.1.1]: https://github.com/crutchcrew/sousvide/releases/tag/v0.1.1
[0.1.0]: https://github.com/crutchcrew/sousvide/releases/tag/v0.1.0
