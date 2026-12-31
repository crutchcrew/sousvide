# DB schema: bring sousvide up to Invidious parity (+ likes)

> **Historical.** The October 2026 plan the current schema came from, kept because code comments and
> the first migration refer to its sections. It describes the design as it was then: the in-memory
> YouTube cache it starts from has since been replaced by the stored cache it proposes. For the
> schema as it is now, see [`diagrams/README.md`](diagrams/README.md).

## Context

sousvide keeps only user data in SQLite (Drizzle, `bun:sqlite`). Everything it gets from YouTube lives in an in-memory TTL cache (`packages/app/src/server/cache.ts`). That cache is lost on restart, and the feed fetches every subscribed channel whenever it misses. Invidious persists that data instead: a shared cache of channels, channel videos and videos, filled by a background refresh job that also produces per-user notifications. Its playlists also carry more metadata (description, privacy, counts, ordering, video snapshots).

Goals:

- Copy most of Invidious's schema. That includes the full YouTube cache and the refresh job (decision: **full parity**).
- **Also store likes**, which Invidious doesn't have.
- **Keep the schema small:** Watch later, likes and watch history are built-in playlists that every user gets automatically. Video metadata is stored once, in `videos`, and linked from both channels and playlists.
- Keep SQLite, Drizzle and our normalized style. Where Invidious uses Postgres arrays (`users.subscriptions[]`, `watched[]`, `notifications[]`, `playlists.index[]`), we use join tables or computed queries.
- Diagrams are kept as Mermaid files in `diagrams/` next to this plan. Render them with `bun run mermaid`.

---

## 1. sousvide: current schema

Sources: `packages/app/src/server/db/schema/users.ts` and `packages/app/src/server/db/schema/library.ts`. They match the live `sousvide.db`.

Diagram: [`diagrams/current.mmd`](diagrams/current.mmd). The file was later overwritten with the
8-table schema as first implemented, so it no longer shows the 6 tables this section describes.

Also: there's no migrations folder (the schema is applied with `drizzle-kit push`). Channel info, uploads and video info are in-memory only (`cached()` in `channel.ts`, `video.ts`, `feed.ts`).

## 2. Invidious schema (Postgres, `config/sql/*.sql`, iv-org/invidious master)

Diagram: [`diagrams/invidious.mmd`](diagrams/invidious.mmd)

## 3. sousvide: proposed schema

Diagram: [`diagrams/proposed.mmd`](diagrams/proposed.mmd)

We go from 6 tables today to 8. Invidious has 9, and the first draft of this plan had 11. Compared with that draft:

- `watch_history`, `video_likes` and `notifications` are gone.
- `channel_videos` and the Invidious `videos` cache merge into one `videos` table, with a small `video_details` cache beside it.

### Design decisions

**One `videos` table for every video we know about.** A video's title, channel, length and publish date are stored once, whether we saw it through a channel refresh, someone's history or a playlist import. `playlist_videos` only holds `(playlistId, videoId, position, addedAt, progress)`.

- **Storage:** a history row today is about 140 bytes of snapshot data per user per video, plus two indexes. It becomes about 45 bytes, with no title or channel text. The video row is shared across users.
- **Stubs:** we sometimes know only a video's id, for example from a takeout playlist CSV. Then we insert a stub row (`updatedAt IS NULL`). The refresh job fills stubs in using the partial index `videos_stub WHERE updatedAt IS NULL`, so it never scans the whole table.
- **Renamed or deleted videos:** titles now update when a video is renamed. A deleted video keeps its row with `unavailable = true`, so playlists never break.

**Availability is two flags, because they mean different things.** I checked both against YouTube on 2026-09-24:

| flag          | Meaning                                                                                                 | How we detect it                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unavailable` | The video is gone: deleted, private or taken down. Nobody can play it, and YouTube returns no metadata. | `/player` returns `playabilityStatus.status = "ERROR"` with no `videoDetails`, or `LOGIN_REQUIRED` with the reason "Private video"                                                                                                                                                 |
| `membersOnly` | The video exists and has full metadata, but only paying members of the channel can play it              | **Listings:** a badge with `style: "BADGE_MEMBERS_ONLY"` ("Members only") on the channel videos tab and on the `UUMO{channelId without UC}` playlist. **Player:** `status = "UNPLAYABLE"` with `errorScreen.playerLegacyDesktopYpcOfferRenderer`, subreason "Members-only content" |

`unlisted` is a third flag, about listing rather than playback: the video plays by link, but its channel no longer lists it, as with the first copy of a video uploaded again. The player reports it (`microformat.isUnlisted`), and a refresh asks about recent uploads that dropped out of the channel's listing. Feeds filter `NOT unlisted`; playlists and history keep the video.

- **Don't trust the status alone:** a normal video fetched with the plain `WEB` client and no PO token also returns `UNPLAYABLE` ("Video unavailable"). Only the members-only offer or badge sets `membersOnly`, and only `ERROR` with no details, or a `LOGIN_REQUIRED` that says the video is private, sets `unavailable`.
- **RSS leaves members-only videos out:** in the sample, 9 of Linus Tech Tips' latest 30 uploads were members-only and none were in the RSS feed. They're only visible from the channel's videos tab or the `UUMO…` playlist. Feeds filter `NOT membersOnly` by default, because we can't play these videos.
- **Why details are split out:** long text like `description` and the extra info JSON goes in `video_details` (1:1, prunable, the equivalent of Invidious's UNLOGGED `videos`). That keeps `videos` rows narrow, so the feed's index range scans read fewer pages. `video_details` rows can be deleted after their TTL without affecting any playlist.

**Comments are imported and stored (`schema/comments.ts`).** Comments used to be fetched live on every request. Now they live in three tables, a pure cache that is safe to prune:

- `comments`: one row per YouTube comment (PK = YouTube's globally unique id), with everything the serializers need (author fields, flags, `content`, `runs` JSON, `publishedText` as sent and `publishedAt` decoded from it once at import (so `published` doesn't move between reads), like and reply counts as YouTube's text, the replies token). `videoId` is an FK to `videos` and cascades; index `comments_video_id` keeps that cascade from scanning. A request for a video with no `videos` row inserts a stub (id only), which the backfill fills in.
- `comment_lists`: one row per stored list. PK `(videoId, list)`, where `list` is `top`, `new` or a parent comment id for its replies. It holds the header count, a `disabled` flag, the YouTube `continuation` after the stored items (null when exhausted), `size` and `fetchedAt` (index `comment_lists_fetched_at` for pruning and the 6 h stale check).
- `comment_list_items`: PK `(videoId, list, position)` → `commentId`. YouTube's order is stored, since the top ranking can't be recomputed locally. FK to the list (cascade) and to `comments` (cascade); index `comment_list_items_comment_id` finds the comments no list references.

API continuations are opaque `sv1.` cursors (`{ list, offset }`), so a page is a primary-key range scan on `comment_list_items`. A missing list is imported by the first request, a short one is extended from YouTube, a list past 6 h is served and refreshed in the background, and `getVideoInfo` queues a top-list import (at most 2 at once). Lists older than 14 days are pruned, then the comments nothing references.

**Video type is one column: `videos.type` = `video | short | livestream | vod | station`.** It replaces Invidious's `live_now`/`premiere_timestamp` pair and our `Upload.streamed`. `scheduledAt` holds the start time of an upcoming premiere or stream. I checked each rule against YouTube with youtubei.js 18 on 2026-09-24:

| type         | How we detect it                                                                                                                                                                                                                                                                                                                                                                                                                  | Where the signal comes from                                                                                                                                                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `short`      | the RSS `<link>` is `/shorts/{id}`; `ShortsLockupView` in channel Shorts tab. **Undetectable in the player:** a short's `/player` response is identical to a normal video. The upsert in `library.ts` must treat `short` (and `station`) as sticky types that are never overwritten by `videoTypeFromBasicInfo` output.                                                                                                           | RSS (fetched by the refresh job) and channel-tab lockup parsing. `ShortsLockupView` is the correct check — no real `LockupView.content_type = SHORT` has been seen in the wild. Fallback: `HEAD /shorts/{id}` returns 200 for a short and 303 for anything else.                            |
| `livestream` | `is_live` or (`is_upcoming` and `is_live_content`). Upcoming livestream: absence of a duration badge **and** absence of a `LIVE` badge in the lockup (fragile, A/B-prone). `scheduledAt` comes from the "Scheduled for M/D/YY, h:mm AM/PM" metadata row text (timezone must be pinned to UTC via `Innertube.create({ timezone: 'UTC' })` — verified live 2026-09-25; without UTC the displayed time follows the host's timezone). | player / `basic_info`; lockup overlays for the channel-tab and feed case.                                                                                                                                                                                                                   |
| `vod`        | `is_live_content` and not `is_live` and not `is_upcoming`. From a lockup: the presence of a duration badge in the `Live/streams` channel tab (authoritative signal), or a metadata row part that starts with "Streamed " (fragile — text-based, not a structured field). The streams cache TTL is 1 h, so a finishing live stream lags up to 1 h before becoming `vod`.                                                           | player / `basic_info`; lockup metadata text for the non-streams-tab case.                                                                                                                                                                                                                   |
| `station`    | `LockupView.content_type = STATION`, which also has a thumbnail badge with the text `STATION` and the `LIVE` icon. **Sticky in the upsert** (see `short` above).                                                                                                                                                                                                                                                                  | **Lists only** (search, feeds). `/player` and `/next` return a station exactly like any live stream (`is_live`, `isLiveContent`), so `videoTypeFromBasicInfo` returns `livestream` for it. Samples: `-OfA04BD4GA` "Michael Jackson: The Station", `-Am44fS8E-8` "Mili: music station 24/7". |
| `video`      | everything else, including premieres (`scheduledAt` is set while one is upcoming). **UNVERIFIED:** no premiere fixture was captured; an `it.todo` lives in `youtube-lockup.spec.ts`.                                                                                                                                                                                                                                              | —                                                                                                                                                                                                                                                                                           |

- **Stations stay stations:** player data can't recognize a station, so the upsert never changes `station` to `livestream`: `type = CASE WHEN videos.type = 'station' AND excluded.type = 'livestream' THEN 'station' ELSE excluded.type END`. If a station ends, it can still become `vod`.
- **Querying by type:** the subscriptions page uses `type = 'video'` (not `'vod'` — VODs were excluded before when `Upload.streamed` was false, and that behavior is preserved). The home feed and recommendation seeds use `type IN ('video', 'vod')`. These filter the in-memory `Upload[]` in `feed.ts` and will eventually filter the `videos` table query.
- **members-only detection in the player:** `playabilityStatus.errorScreen.playerLegacyDesktopYpcOfferRenderer.offerId === 'sponsors_only_video'`. The offer-id check is required — other YPC offers (paid content) have different ids and are not members-only.
- **Search returns `videoRenderer` (YTNodes.Video), not `LockupView`**, for normal videos; `LockupView` appears only for stations and playlists. Search implementation will need a sibling `parseVideoRenderer` (fields to map: `upcoming` epoch from `upcomingEventData.startTime`, `BADGE_STYLE_TYPE_LIVE_NOW` for live, `thumbnailOverlayTimeStatusRenderer.style = UPCOMING` for upcoming; members-only badge in search unverified). Do NOT build this yet.

**Watch later, likes and history are built-in playlists.**

- `playlists.kind` is `watch_later | liked | history | null`. A partial unique index on `(userId, kind) WHERE kind IS NOT NULL` guarantees one of each per user.
- The ids are deterministic, following YouTube's own playlist ids: `WL` + userId, `LL` + userId, `HL` + userId. Any lookup ("is this liked", "record a watch") goes straight to the `playlist_videos` primary key, without first querying `playlists`. The prefixes are uppercase and our nanoids are lowercase, so they can't collide.
- The three playlists are created in the same transaction as the user in `register()`. The migration adds them for existing users.
- `privacy` is always `private` for these three, enforced in app code.

**History keeps one row per video.** The `(playlistId, videoId)` primary key allows one row per video. Watching a video again updates `addedAt`/`position` to now, so it moves to the top. This is the same as Invidious's `watched[]`, which is also a set. The trade-off: we lose the individual re-watches that `watch_history` keeps today, and a takeout import keeps only the latest watch of each video. If we need re-watch counts later, a `watchCount` column on `playlist_videos` handles it without a new table.

**A single sort key.** `position` defaults to `addedAt` in ms. That means:

- History and likes, which are ordered by time, and user playlists, which are appended at the end, all use one index, `(playlistId, position)`.
- To reorder a user playlist, a video's position is set between its neighbours' values (renumber the playlist when the gap runs out).
- Every write to history maintains just the one index, not a second index on `addedAt`.

**Notifications are computed, not stored.** Invidious writes an item to `users.notifications[]` for every subscriber of every new upload, and removes it again when the video is watched. We store only `users.notificationsSeenAt` and compute:

```sql
SELECT v.* FROM subscriptions s
JOIN videos v ON v.channelId = s.channelId AND v.publishedAt > :seenAt
WHERE s.userId = :user
  AND NOT EXISTS (SELECT 1 FROM playlist_videos h WHERE h.playlistId = 'HL' || :user AND h.videoId = v.id)
ORDER BY v.publishedAt DESC LIMIT 100
```

That's one index seek per subscription plus one primary-key probe per candidate. The refresh job writes nothing per user. It also avoids a problem the merged `videos` table would otherwise cause: a video that was already known (from someone's history) before it showed up in the feed would never have produced a notification.

**Counts and indexes.** `playlists.videoCount` is maintained by `AFTER INSERT/DELETE` triggers on `playlist_videos`. The triggers are added as custom SQL in the migration, so imports and the app can't let the count drift. Optional: create `playlist_videos` as `WITHOUT ROWID` to store its rows in primary-key order. That removes the separate primary-key index, about half of that table's storage. Drizzle can't declare it, so it would be a hand edit to the generated `CREATE TABLE`.

### Watch page for a signed-in user

The session lookup (`sessions ⨝ users`) already runs on every request, so the user row is in memory. The ids of the built-in playlists are derived from `userId`, so neither `users` nor `playlists` is joined. The page needs two reads:

```sql
-- 1. The video. On a miss, or when video_details is stale, fetch from YouTube and upsert.
SELECT v.*, c.title AS channelTitle, c.handle, c.avatarUrl, d.description, d.fetchedAt
FROM videos v
LEFT JOIN channels c ON c.id = v.channelId
LEFT JOIN video_details d ON d.videoId = v.id
WHERE v.id = :video;

-- 2. The user's state for this video: one row per built-in playlist that contains it.
SELECT
  EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = 'LL' || :user AND videoId = :video) AS liked,
  EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = 'WL' || :user AND videoId = :video) AS watchLater,
  (SELECT progress FROM playlist_videos WHERE playlistId = 'HL' || :user AND videoId = :video) AS progress,
  EXISTS (SELECT 1 FROM subscriptions WHERE userId = :user AND channelId = :channel) AS subscribed;
```

It then writes `recordWatch` (an upsert of the `HL` row). The player saves `progress` with one statement per heartbeat: an `INSERT … SELECT FROM videos … ON CONFLICT (playlistId, videoId) DO UPDATE SET progress` that touches only `progress` on an existing row, creates no stub `videos` row and skips live videos.

Measured with bun:sqlite on a seeded copy of the proposed schema (200k videos, 300k `playlist_videos`, 50k subscriptions, `playlist_videos` created `WITHOUT ROWID`):

| Query                          | Plan                                                                                    | Time                                          |
| ------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1. video                       | 3 primary-key lookups (`videos`, `channels`, `video_details`)                           | about 3 µs                                    |
| 2. user state                  | 3 primary-key lookups on `playlist_videos` + 1 covering-index lookup on `subscriptions` | about 5 µs                                    |
| Record a watch / save progress | 1 primary-key lookup each (progress: one statement)                                     | a few µs; real writes also pay the WAL commit |

Updating `progress` touches none of the indexes, so saving it often is cheap.

### Main queries and the index each one uses

| Query                                                   | Access path                                                                                                                                                                             |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subscription feed (last 30 days, newest first)          | `subscriptions` PK prefix `userId` → per channel, range scan on `videos(channelId, publishedAt)` → sort by `publishedAt`, `LIMIT 60`                                                    |
| Hide or mark watched videos in a feed of about 60 cards | `playlist_videos` PK `(HL…, videoId IN …)`                                                                                                                                              |
| Watch page: liked, in Watch later, progress             | `playlist_videos` PK `(LL…/WL…/HL…, videoId)`, see above                                                                                                                                |
| History / likes / playlist page                         | range on `playlist_videos(playlistId, position)` in `position` order (newest first for history and likes), `LIMIT 50` using a keyset cursor on `position` → `videos` PK → `channels` PK |
| Record a watch or a like                                | upsert `videos` + upsert `playlist_videos`; the count trigger updates `playlists`                                                                                                       |
| Notifications badge                                     | the query above, with a `LIMIT`                                                                                                                                                         |
| Refresh job: which channels to refresh                  | `channels(refreshedAt)` in order, filtered with `EXISTS` on `subscriptions(channelId)`                                                                                                  |
| Stub backfill                                           | partial index `videos(updatedAt) WHERE updatedAt IS NULL`                                                                                                                               |
| Prune the details cache                                 | `video_details(fetchedAt)`                                                                                                                                                              |
| Comments page (20)                                      | `comment_lists` PK `(videoId, list)` for the list row; range on `comment_list_items` PK `(videoId, list, position)` joined to `comments` PK                                             |
| Watch page comments teaser                              | `comment_lists` PK `(videoId, 'top')`, then item `position` 0 and its `comments` row: two primary-key reads                                                                             |
| Replies token of a comment                              | `comments` PK                                                                                                                                                                           |
| Prune comment lists and comments                        | `comment_lists(fetchedAt)`, then `comments` rows with no `comment_list_items(commentId)` match                                                                                          |

### How each Invidious item maps to ours

| Invidious                                             | sousvide                              | Why                                                                                                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users.email` / `password`                            | `users.username` / `passwordHash`     | Keep as they are                                                                                                                                                                                             |
| `users.preferences` (JSON)                            | `users.preferences` json              | `text({ mode: "json" }).$type<Preferences>()`. Starts with a subset: `autoplay`, `quality`, `speed`, `volume`, `captions`, `related_videos`, `watch_history`, `dark_mode`, `default_home`, `save_player_pos` |
| `users.subscriptions[]`                               | `subscriptions`                       | Join table. Now has an FK to `channels`, and `title` moves to `channels`                                                                                                                                     |
| `users.watched[]`                                     | the `HL` playlist                     | Same set semantics as Invidious, ordered by the last watch                                                                                                                                                   |
| `users.notifications[]`                               | `users.notificationsSeenAt` + a query | Computed, so nothing is written per subscriber                                                                                                                                                               |
| `users.updated`, `session_ids.issued`                 | `updatedAt`, `createdAt`              |                                                                                                                                                                                                              |
| `users.feed_needs_update`, `users.token`              | —                                     | We have no materialized feed view and no legacy API token                                                                                                                                                    |
| `channels`                                            | `channels`                            | `subscribed` (PubSub lease) is dropped: we have no PubSub. We add `handle` and `avatarUrl` because `ChannelInfo` needs them                                                                                  |
| `channel_videos` + `playlist_videos` snapshot columns | `videos`                              | Stored once, shared                                                                                                                                                                                          |
| `channel_videos.live_now`, `premiere_timestamp`       | `videos.type`, `scheduledAt`          | One enum instead of flags; adds `short`, `vod` and `station`                                                                                                                                                 |
| `videos` (info JSON cache)                            | `video_details`                       | 1:1 with `videos`, prunable                                                                                                                                                                                  |
| `playlists.privacy` enum                              | `text({ enum })`                      | SQLite has no enums                                                                                                                                                                                          |
| `playlists.index[]` + `playlist_videos.index`         | `playlist_videos.position`            | One integer order column. PK `(playlistId, videoId)` dedupes; Invidious allows duplicate videos                                                                                                              |
| `nonces`                                              | — (deferred)                          | Only needed for CSRF/API tokens. Cookie sessions don't need it yet                                                                                                                                           |
| `annotations`                                         | — (skipped)                           | YouTube removed annotations in 2019                                                                                                                                                                          |
| —                                                     | the `LL` playlist                     | Likes, our addition. The takeout `Liked videos.csv` imports into it                                                                                                                                          |

---

## Implementation plan

**Status (2026-09-24):**

- **Done:** Steps 0 and 1, and the Step 2 changes that keep existing features working on the new schema:
  - `register()` creates the built-in playlists.
  - Subscriptions read and write `channels`.
  - Takeout imports write to `channels`, `videos` and the built-in playlists (`Liked videos` → `LL`).
  - `User.preferences` is filled in with defaults.
- **Next:** the rest of Step 2 (`server/library.ts`, the likes and progress APIs, the like button, `recordWatch`) and Steps 3–4.
- **Implementation notes:**
  - Existing databases were discarded. There is a single migration, `src/db/migrations/…_init`, generated from the schema, with two hand additions Drizzle can't declare: `playlist_videos` is `WITHOUT ROWID`, and the `videoCount` triggers.
  - `db/index.ts` migrates with foreign keys off, runs `foreign_key_check`, then turns them on.
  - Import counts come from the trigger-maintained `videoCount`, because bun:sqlite's `changes` also counts rows the triggers write.

### Step 0: migration infrastructure

- `packages/app/drizzle.config.ts`: add `out: "./src/db/migrations"`.
- `packages/app/package.json`: add `"db:generate": "bunx drizzle-kit generate"`.
- `packages/app/src/server/db/index.ts`: run `migrate(db, { migrationsFolder: "src/db/migrations" })` from `drizzle-orm/bun-sqlite/migrator` at startup.
- Existing databases are discarded rather than migrated (re-import the takeout). A single `init` migration creates the whole schema. Two hand edits are added to it, and must be kept if a later migration recreates these tables:
  1. `playlist_videos` is `WITHOUT ROWID`.
  2. The `videoCount` triggers on `playlist_videos`.

### Step 1: schema files

- `schema/users.ts`: add `preferences`, `notificationsSeenAt`, `createdAt` and `updatedAt` to users, and `createdAt` to sessions. Export the `Preferences` type and `DEFAULT_PREFERENCES`.
- New `schema/youtube.ts`: `channelsTable`, `videosTable` (with the partial stub index and `type: text({ enum: VIDEO_TYPES })`) and `videoDetailsTable`. Export `VideoType`.
- `schema/library.ts`:
  - `subscriptions`: add the FK to channels, `createdAt` and an index on `channelId`; drop `title`.
  - `playlists`: add the new columns, the `kind` enum and the partial unique index on `(userId, kind)`.
  - `playlist_videos`: add `position` and an index on `(playlistId, position)`, and make `videoId` an FK to `videos`.
  - Remove `watchHistoryTable`.
  - Add a `systemPlaylistId(userId, kind)` helper that returns `WL`/`LL`/`HL` + userId.
- Timestamps use `integer({ mode: "timestamp_ms" })` and ids use the nope-id `id()` helper, as the existing files do.

### Step 2: user data paths

- `server/auth.ts`: `register()` inserts the user and its three built-in playlists in one transaction.
- `server/user.ts`:
  - `subscribeToChannel` upserts the `channels` row (from `getChannelInfo`) before inserting.
  - `getSubscriptionList` joins `channels` for the title.
  - Add `getPreferences(user)`.
- New `server/library.ts`, shared by likes, watch later and history:
  - `addToPlaylist`, `removeFromPlaylist`, `hasVideos(playlistId, videoIds)` and `listPlaylistVideos(playlistId, cursor)`.
  - `recordWatch(user, video)`, which checks the `watch_history` preference first.
  - `saveProgress(user, videoId, seconds)`, one upsert statement per heartbeat, and `getVideoState(user, videoId, channelId)`, which runs read 2 from the watch-page section as one `SELECT` of scalar subqueries.
  - `getHistoryProgress(user, videoIds)`, one primary-key range read of the user's history rows (`videoId -> progress`), with `isWatched` in `lib/watch-progress.ts` deciding "watched" (80% of the duration; where a video resumes, or that it starts over, is `resumeAt` in `packages/player/src/resume.ts`).
  - `upsertVideo(info)`.
- `server/import/takeout.ts`: `parsePlaylist` maps `Watch later` and `Liked videos` to their `kind`s. Add a `Liked videos` case to `takeout.spec.ts`.
- `server/import/store.ts`:
  - All imports insert or ignore `channels` and `videos` rows first. History entries carry a title and channel, so they create full rows; playlist CSV entries create stubs.
  - Playlists with a `kind` go to the matching built-in playlist id.
  - `importHistory` keeps the latest `watchedAt` per video: `ON CONFLICT DO UPDATE SET addedAt = max(...)`.
- New `pages/api/ratings/[videoId].ts` (originally `likes/`), modeled on `pages/api/subscriptions/[channelId].ts`. The `liked_videos_insert` / `liked_videos_delete` triggers on `playlist_videos` (migration `20261019225857_video_ratings`) keep ratings in sync with the Liked playlist and aren't in Drizzle's snapshot, so any future migration that rebuilds `playlist_videos` must recreate them.
- A like button on `watch.astro`, modeled on `components/subscribe-button.tsx`.
- `watch.astro` calls `recordWatch` and `getVideoState`, and passes `progress` to the player as its start time.
- New `pages/api/progress/[videoId].ts`: the player posts `{ seconds }` there every 10 s while playing, and on pause, ended, `pagehide` and `visibilitychange` to hidden (the last two via `sendBeacon`).
- Progress arrives with the videos: the subscription feed and playlist pages LEFT JOIN the viewer's `HL` row by primary key, and the home feed does one `getHistoryProgress` read per request, copying its cached videos to attach progress. YouTube-sourced lists use `withWatchProgress`.
- The history and playlist pages read through `listPlaylistVideos`.

### Step 3: persistent YouTube cache (write-through)

- `server/channel.ts`: `getChannelUploads` and `getChannelInfo` upsert into `videos` and `channels` after each fetch. `Upload.streamed` becomes `Upload.type`: `fetchRss` reads `short` from the `/shorts/` link, and the streams tab sets `livestream`/`vod`.
- `server/youtube.ts`: `parseLockup` returns `membersOnly` (from `BADGE_MEMBERS_ONLY`) and a `type` (`SHORT` → `short`, `STATION` → `station`, `LIVE` badge → `livestream`) instead of dropping those lockups; callers filter by type.
- New `videoTypeFromBasicInfo(basic_info)` in `server/video.ts`, using the rules in the video type table. The in-memory `cached()` stays in front as an L1 cache.
- `server/feed.ts`:
  - `loadSubscriptionUploads` reads `subscriptions ⨝ videos` where `publishedAt >= cutoff`. It fetches live only for channels whose `refreshedAt` is null or stale.
  - `getChannelsInfo` reads `channels`.
  - `watchProgress`/watched status comes from `hasVideos(HL…, ids)`.
- `server/video.ts`: `getVideoInfo` reads `videos` ⨝ `video_details` when `fetchedAt` is fresh. Otherwise it fetches from YouTube and upserts both.

### Step 4: refresh job and notifications

- New `server/jobs/refresh-channels.ts`, run in-process like Invidious's `RefreshChannelsJob`. It starts once from `middleware.ts` behind a `globalThis` guard, and every few minutes it:
  1. picks the N subscribed, non-deleted channels with the oldest `refreshedAt` and refreshes them with `getChannelUploads` (bounded concurrency via `mapLimit`).
  2. upserts `videos` with `type` (the station rule applies) and sets `refreshedAt`. It re-checks channels' `livestream` rows so finished streams become `vod`. If the channel is not found, it sets `deleted = true`.
  3. fills in up to K stub `videos` rows using `getVideoInfo`. If a video is gone, it sets `unavailable = true`. If it's members-only, it sets `membersOnly = true` and still saves the metadata.
  4. deletes `video_details` rows past their TTL.
- New `server/notifications.ts`:
  - `listNotifications(user)` and `countNotifications(user)` run the computed query.
  - `markNotificationsSeen(user)` sets `notificationsSeenAt = now`.

### Critical files

`packages/app/drizzle.config.ts`, `packages/app/src/server/db/index.ts`, `packages/app/src/server/db/schema/{users,library,youtube}.ts`, `packages/app/src/server/{auth,user,channel,video,feed}.ts`, `packages/app/src/server/import/{takeout,store}.ts`, `packages/app/src/pages/api/imports/[kind].ts`, `packages/app/src/pages/watch.astro`, `packages/app/src/pages/feed/{history,playlists}.astro`, new `packages/app/src/server/{library,notifications}.ts`, new `packages/app/src/server/jobs/refresh-channels.ts`, new `packages/app/src/pages/api/ratings/[videoId].ts`, `packages/app/src/middleware.ts`.

Existing helpers to reuse: `cached` and `mapLimit` (`server/cache.ts`), `getChannelInfo`, `getChannelUploads` and `getChannelsInfo` (`server/channel.ts`), `getVideoInfo` (`server/video.ts`), `isChannelId` and `isVideoId` (`server/youtube.ts`), and the `id` nanoid pattern in the schema files.

## Verification

1. `cd packages/app && bun run db:generate` reports no schema changes. The `init` migration still has `WITHOUT ROWID` and the triggers.
2. Start from a fresh `sousvide.db`, then `astro dev --background`. The migrations run on boot. Check `sqlite3 sousvide.db .schema` against the proposed diagram.
3. After an import, `videoCount` matches `count(*)` for every playlist, and re-importing the same files adds nothing.
4. Performance: run `EXPLAIN QUERY PLAN` on each query in the "Main queries" table. Each should show `SEARCH … USING INDEX` / `PRIMARY KEY`, with no `SCAN videos` or `SCAN playlist_videos`. Seed about 100k history rows and check that the feed and history pages stay in single-digit ms.
5. `bun test`: the existing tests, the new `Liked videos` takeout case, and unit tests for `videoTypeFromBasicInfo` and the `parseLockup` type mapping. Use fixtures for a short, a live stream, a VOD, a station lockup and a premiere.
6. Manual:
   - Register and check that the three built-in playlists exist. Import a takeout.
   - Like and unlike on `/watch`, then check the `LL…` rows.
   - Watch a video twice and check it stays one `HL…` row that moves to the top.
   - Feeds load from `videos` after a restart.
   - Run the refresh job, then check that stubs get filled and new uploads appear in the notifications query until they're watched or marked seen.
