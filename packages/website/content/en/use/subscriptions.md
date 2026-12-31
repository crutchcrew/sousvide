---
title: Subscriptions and the home feed
sidebarLabel: Subscriptions
description: Subscribe to channels, read the home feed and the subscription feed, and import subscriptions from other apps.
---

## Subscribe

Use the subscribe button on a channel page, a video or a search result. Subscriptions are listed in the sidebar and on
the **Subscriptions** page, which shows the number of channels. You need an account to subscribe.

After registration, a short welcome flow lets you set a display name and picture, import
subscriptions, choose playback defaults, and decide what the home feed recommends and what history is
kept. Every step can be skipped, and **Skip setup** leaves at once. It is shown until you finish or
skip it; an unfinished flow starts again at your next sign-in, and everything can be changed later in
Settings.

## Home feed

The home page mixes popular videos you have not watched from your subscriptions with
recommendations: videos related to what you watch and like, which can come from channels you don't
subscribe to. When there is nothing new, the page says so and links to search and your
subscriptions. With no subscriptions it suggests subscribing or importing.

Each refresh shows other videos first. One you were shown and didn't open comes back after three
days, or sooner when there is nothing else left to show. This needs **Watch History** on, in
[recommendation settings](settings.md#recommendations); with it off, a refresh only reshuffles.
Going back to the home page from a video brings back the feed you left.

Channels on the community [AiSList](../reference/environment-variables.md#aislist-filter) of AI-generated
content are not recommended unless you turn off **Hide AI-generated channels** in
[recommendation settings](settings.md#recommendations); if you subscribe to one, its videos still show in
your subscriptions.

To keep a kind of video out of the feed, use [recommendation settings](settings.md#recommendations).
To remove a single video or channel, use **Not interested** or **Don't recommend channel** in a
video's menu.

## Subscription feed

The **Subscriptions** page lists recent uploads from your channels, on two tabs:

- **Latest videos**: recent uploads.
- **Hidden**: recent videos from channels you hid. Hiding a channel removes it from the main
  subscription feed and from recommendations, and you stay subscribed. See
  [hidden content](library.md#hidden-content).

Tick **Hide watched** beside the tabs to leave out videos you have watched (80% or more played, or any
video in your history when positions are not saved). The choice applies to both tabs and to the past
streams on the Live page, and is kept on your account.

To follow one topic at a time, select **New group**, name the group and tick its channels. A channel can be
in several groups. The links above the tabs then show **All** channels, the **Ungrouped** ones or one
group, on both tabs. **Edit group** renames the group on screen, changes its channels or deletes it.
Deleting a group never unsubscribes you, and unsubscribing takes the channel out of its groups. Groups are
kept on your account.

The **Live** page, linked in the sidebar, has the streams: **Live now** for the channels that are
streaming, with their number shown beside the sidebar link, and **Past streams** for the ones that
ended recently.

## Search and channels

Search YouTube from the search box. Filter the results by videos, channels, shorts, playlists or live
streams. A channel page has the tabs the channel offers (videos, live streams, shorts, playlists,
podcasts, releases, shows, courses and posts), a search within the channel and an about section.
Shorts open in the regular player; there is no vertical shorts player yet.

Paste a YouTube video link into the search box and submit it to open the video, at the link's start
time and in its playlist. A link from a mix, or from Watch later or Liked videos on YouTube, opens the
video alone. The link has to be the whole query. To search for a link's text instead, put a backslash
before it: `\https://youtu.be/dQw4w9WgXcQ`.

## Import your data

Go to **Settings → Data** to import subscriptions, playlists and watch history. Files are processed on
your server and never sent anywhere else. There is no source to pick: drop or choose the export file and the
server recognizes its format from the contents. It then shows what the file holds (channels, playlists and
videos, only the kinds with something in them), nothing is imported until you press the import button, and
you choose which kinds to import when it holds several. A file that no importer recognizes is reported as
"Data format is not recognized", and nothing is added. Exports to bring:

| Format         | What to export                                                                                                                                                                                                                                                             | What it brings                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| sousvide       | In sousvide, open Settings → Data and select **Download backup**. Upload the `.json` file. See [back up your library](library.md#back-up-your-library).                                                                                                                    | Everything in your library except subscription groups                                  |
| Google Takeout | At [Google Takeout](https://takeout.google.com), choose YouTube and YouTube Music, then subscriptions, playlists and history, with JSON as the history format. Upload the whole `.zip`, or `subscriptions.csv`, the playlist `… videos.csv` files or `watch-history.json`. | Subscriptions, playlists, watch history                                                |
| TubeHaus       | Choose **TubeHaus backup** and upload the version 1 `.json` file. The backup includes Watch later, watch times and saved positions. The Invidious export leaves these out.                                                                                                 | Subscriptions, playlists, history, ratings, hidden channels                            |
| Invidious      | On your Invidious instance, open Settings → Import/Export data → Export data as JSON. Upload the `.json` file.                                                                                                                                                             | Subscriptions, playlists, watch history                                                |
| NewPipe        | In NewPipe, open Settings → Backup and restore → Export database, or export subscriptions from the Subscriptions tab. Upload the database `.zip` or the subscriptions `.json`.                                                                                             | Subscriptions, playlists, history with positions (database) or subscriptions (`.json`) |
| FreeTube       | In FreeTube, open Settings → Data Settings and export subscriptions, playlists or history. Upload one exported `.db` file.                                                                                                                                                 | One of subscriptions, playlists or history                                             |
| OPML           | Export subscriptions as OPML from any feed reader that supports it. Upload the `.opml` or `.xml` file.                                                                                                                                                                     | Subscriptions only                                                                     |

While an import runs, the feed shows its progress. Upload size limits and the per-user history cap
are listed in [rate and size limits](../operate/limits.md).

To take your library from sousvide to another app, see [export to another
app](library.md#export-to-another-app).
