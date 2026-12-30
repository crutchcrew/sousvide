---
title: Settings
description: Profile, appearance, player, security, data, recommendations and hidden content settings.
---

Open **Settings** from the user menu in the header. It has seven tabs. Appearance and recommendations
save as soon as you change them; the other forms have a save button.

## Profile

Set your display name and an optional email address. The profile also holds your avatar:

- Upload a picture (JPEG, PNG, WebP, GIF or AVIF). The server re-encodes it to WebP, and uploads
  are limited to 2 MiB.
- Or import your Gravatar. If you register with an email, the server looks for a Gravatar once.
  Without a picture, your initials stand in.

## Appearance

- **Theme**: system, light or dark. System follows your device.

The choice applies at once and is saved to your account and to a cookie, so signed-out pages match.

## Player

- **Send playback diagnostics**: off by default. See
  [playback problems](../troubleshooting/playback.md#send-playback-diagnostics).
- **Arrow key skip**: how far the left and right arrow keys, and a double-tap on either side of the
  video, jump, from 5 to 60 seconds in steps of 5.
  The default is 10.
- **Keyboard shortcuts**: on by default. Turns the letter, number and punctuation keys on the watch
  page on or off. It leaves Space, Esc, Home, End and the arrow keys alone. See [player
  controls](watching.md#player-controls).
- **Preferred quality**: Auto, a resolution from 144p to 2160p, or Max. The default is Auto.
- **Preferred quality on cellular**: the same choices, used on a cellular connection.
- **Minimum offered quality**: the lowest resolution from 144p to 2160p that the player offers. The
  default is 144p.
- **Show dislikes**: on by default. Shows the estimated dislike count from Return YouTube Dislike
  next to the dislike button. See [dislike counts](watching.md#dislike-counts).
- **SponsorBlock**: a switch for using segments, a **Show segments only on hover** switch (off by
  default; on a touch screen the segments show whenever the player's controls do), and two
  checkboxes per category: **Segment** and **Skip button**. By default only the skip button is on,
  for sponsors, intermissions and intros, endcards and credits, non-music sections and exclusive
  access. Nothing is skipped automatically. See [SponsorBlock](watching.md#sponsorblock).

Select **Save player settings** to keep your changes.

## Security

Change your password (at least 8 characters), or delete your account. Changing your password signs
out your other browsers and every connected app. When the instance has the Invidious-compatible API
on, **Connected apps** lists the apps you signed in with a token; revoke one to sign it out (see
[connect apps](apps.md)).

Deleting an account permanently
removes your subscriptions, playlists, playlist videos, history and likes. The last admin cannot
delete their account; promote another user first.

## Data

Import subscriptions, playlists and watch history from Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube
or an OPML file. See [import your data](subscriptions.md#import-your-data).

**Download backup** saves your library, except subscription groups, as one file that you can import again. See [back up
your library](library.md#back-up-your-library).

The same section makes a file for another app. See [export to another
app](library.md#export-to-another-app).

## Recommendations

Choose which kinds of video can appear in your recommendations: VODs (past live streams), live
streams and stations (24/7 streams). VODs and stations are on by default and live streams are off.
Turning VODs off also keeps your subscriptions' VODs off the home feed; the **Live** page still
lists them under **Past streams**.

Under **History**, **Watch History** and **Video watch progress** decide whether the videos you watch
and your position in them are recorded. Both are on by default. With **Watch History** on, the home
feed also records which videos it showed you and which you opened, and uses that to tune your
recommendations; these records are deleted after 30 days. Turning history off stops recording both
and keeps what is already there. Recommendations still show, and **Not interested** and **Don't
recommend channel** still apply, but nothing new is learned from what the feed shows you or what you
open. Clearing history on the History page deletes your watch history and the home feed's records;
counts already added to the instance's anonymous daily totals stay.

When the instance uses the [AiSList](../reference/environment-variables.md#aislist-filter), **Hide
AI-generated channels** keeps channels on that community list of AI-generated content out of your
recommendations. It is on by default; turn it off to see them again. The checkbox is not shown when
the instance has the AiSList off.

**Search suggestions** suggests searches while you type in the site's search fields. It is on by
default. The server then sends the unfinished query to YouTube, and your browser contacts only the
server; a pasted YouTube link, or an address that starts with `http://` or `https://`, is not sent,
but any other address is. Turn it off to send nothing until you search. On a public instance,
signed-out visitors have the same checkbox at the bottom of every page, and it is kept in their
browser.

This tab also lists the channels and videos you told sousvide not to recommend, with an **Allow**
action for each.

## Hidden content

Hidden channels and videos, with an action to bring each back. See
[hidden content](library.md#hidden-content).
