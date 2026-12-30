---
title: Library
description: Watch history, liked videos, Watch Later, playlists and hidden content.
---

The sidebar links to your library: **Playlists**, **Watch later** and **History**. **Liked** leads
the Playlists page, next to Watch later. They need an account.

## History

**History** lists the videos you watched, grouped by day. The search box above the list finds videos
by title or channel name. **Mark as watched** in a video's menu adds a video you saw elsewhere.
Remove one video with its remove button, or use **Clear all history**. The player remembers your
position so a video resumes where you left it.
To bring in history from another app, see [import your data](subscriptions.md#import-your-data). An
instance keeps at most 50,000 history entries per user, keeping the newest; see
[rate and size limits](../operate/limits.md).

## Private session

To watch something without recording it, open the account menu and choose **Start private session**.
It applies to that tab only, across pages and reloads, until you open **Private** (a mask icon on a
narrow screen) in the header and choose **End private session**. Your settings don't change, and
your other tabs keep recording.

During the session, the videos you watch are not added to your history, your saved positions stay as
they were, and nothing you see or open on the home feed affects your recommendations. What was
already under way when you started the session, such as a position being saved or the home feed
loading, is still recorded. A video you watched in the session stays unrecorded after you end it,
until you open it again. A link you open in a new tab is not private and is recorded as usual. A
duplicate of the tab may start private too: check for **Private** in the header.

If the browser blocks the tab's storage, the app can't tell whether the tab is private. The header then
shows **Not recording** (a question mark on a narrow screen), and nothing is recorded in that tab
until you open it and choose **Record in this tab**. This works once the browser allows the storage.

A private session does not make you anonymous. It doesn't cover:

- Your browser's history.
- The logs of the server and of a proxy in front of it, and the video details the server caches for
  everyone.
- The requests the server makes to YouTube and other services.
- What you do on purpose: saving, liking, hiding or subscribing, **Mark as watched**, and changing
  settings.

## Likes and Watch Later

Like a video with the like button below the player. Liked videos are listed under **Liked**.
Save a video for later with **Save to Watch later** on the watch page or in a video's menu; it is
listed under **Watch later**. Both open on a playlist page, where you can remove videos.

## Playlists

Save a video to a playlist with **Save to playlist** on the watch page or in a video's menu. The
same dialog creates a new playlist. On **Playlists**, each playlist shows its video count, privacy
and last update.

On a playlist page you can:

- **Play** it, or **Shuffle** it.
- Edit its name and description.
- Set its privacy to **private**, **unlisted** or **public**. New playlists are private.
- Reorder videos by dragging them, or with the up and down arrow keys.
- Remove videos, or delete the playlist.

A private playlist stays private in every access mode. Public and unlisted playlists are visible to
anonymous viewers only when the instance is in public access mode.

You can also copy a YouTube playlist to your own playlists with **Copy to my playlists**. YouTube
radio mixes are not supported.

## Hidden content

Hide a video or a channel from a video's menu. In **Settings → Hidden content**, hidden channels
and videos are listed, each with an action to bring it back.

- A hidden channel disappears from your subscription feed and from recommendations. You stay
  subscribed, and its recent videos appear on the **Hidden** tab of the
  [subscription feed](subscriptions.md#subscription-feed).
- A hidden video disappears from your feeds and lists. Hiding a video does not change your
  recommendations.

**Not interested** and **Don't recommend channel** are separate: they only affect recommendations.
See [recommendation settings](settings.md#recommendations).

## Back up your library

Go to **Settings → Data** and select **Download backup** for one `.json` file with your whole
library: subscriptions, playlists with their privacy, description and order, Watch later, liked and
disliked videos, watch history with your position in each video, and hidden channels and videos.
Private playlists are included, so keep the file private. Your account, your settings, your
subscription groups and your recommendation choices (**Not interested**, **Don't recommend channel**)
are not in it.

Everything is ticked at first. The backup has only what is ticked, so for a full one leave every box
ticked.

To restore it, [import the file](subscriptions.md#import-your-data) on the same page, on this server
or another one. Importing only adds what is missing: ratings you have now and newer positions stay,
and missing videos go to the top of your playlist with the same title. If that playlist is shared
more widely than the one in the backup, the backup's is added separately, with “(imported)” in its
title.

A file from another app never adds videos to a playlist you share. If your playlist with the same
title is public or unlisted, they go to a separate private one, with “(imported)” in its title.

## Export to another app

To take your library to another app, pick its format in the same section of **Settings → Data**,
untick what you want to leave out, and download the file. What a format can't hold is shown there
with the reason.

| Format          | For                                                               | What it keeps                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| sousvide backup | sousvide, on this server or another one                           | Everything but subscription groups: subscriptions, playlists, liked and disliked videos, Watch later, history with times and positions, hidden channels and videos |
| Google Takeout  | Apps that import a Google Takeout, such as LibreTube and TubeHaus | Subscriptions, playlists with their description and privacy, liked videos, Watch later, history with times but without positions                                   |
| FreeTube        | FreeTube                                                          | Subscriptions, playlists with their description, liked videos as Favorites, Watch later, history with times and positions                                          |
| Invidious       | Invidious                                                         | Subscriptions, playlists with their description and privacy, liked videos and Watch later as private playlists, history without times or positions                 |
| TubeHaus        | TubeHaus                                                          | Subscriptions, playlists, liked videos and Watch later as playlists, history without times or positions                                                            |
| OPML            | Feed readers, and any app that imports OPML                       | Subscriptions only                                                                                                                                                 |

The formats for NewPipe and Piped:

| Format                | For                   | What it keeps                                                                                         |
| --------------------- | --------------------- | ----------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe 0.27 or later | Subscriptions, playlists, liked videos and Watch later as playlists, history with times and positions |
| NewPipe subscriptions | NewPipe               | Subscriptions only                                                                                    |
| Piped                 | Piped                 | Subscriptions, playlists, liked videos and Watch later as playlists                                   |

Importing the NewPipe file replaces all subscriptions, history and playlists in NewPipe, even the
kinds you left out of it. In NewPipe, open **Settings → Backup and restore**, choose **Export
database** to keep a copy, then **Import database**. The NewPipe subscriptions file replaces
nothing: **Import subscriptions** in the same place adds its channels to the ones you have.

To keep what NewPipe already has, merge it into your library first:

1. In NewPipe, open **Settings → Backup and restore** and choose **Export database**.
2. [Import that ZIP](subscriptions.md#import-your-data) into sousvide, which adds it to your
   library.
3. Export to NewPipe with every kind of data ticked, and import that file in NewPipe.

This still loses channel groups, bookmarked online playlists, search history, how many times you
watched a video, and anything from services other than YouTube. Playlists named “Watch later” or
“Liked videos” come back with “(imported)” added.

The Piped file is a ZIP, which Piped can't open, so unpack it first. Then import
`subscriptions.json` on Piped's Subscriptions page and `playlists.json` on its Playlists page. Empty
playlists are left out, and importing `playlists.json` twice creates its playlists twice.

In Invidious, open **Settings → Import/export data** and choose **Import Invidious JSON data**. By
default, Invidious takes at most 500 videos in a playlist, so the export splits a longer one into
parts, such as “Mix” and “Mix (part 2)”; for TubeHaus the limit is 5,000. If your Invidious server
has a lower limit, the import stops at the first playlist that is over it. Importing the same file
into Invidious twice creates its playlists twice.

The Google Takeout and FreeTube files are ZIP archives. Unpack them first: most apps take the files
inside one at a time. In FreeTube, open **Settings → Data** and choose `freetube-profiles.db` for
**Import Subscriptions**, `freetube-playlists.db` for **Import Playlists** and `freetube-history.db`
for **Import History**. An imported video replaces its entry in FreeTube's history, even a newer
one, so save a copy with **Export History** first.

To move your library between sousvide servers, use the sousvide backup. Imported back into sousvide,
a Google Takeout or FreeTube file loses positions and the description and privacy of playlists: a
Takeout has no positions, and sousvide doesn't read the rest. It also refuses a Takeout with more
than 200 playlist files, counting Watch later, liked videos and `playlists.csv`.
