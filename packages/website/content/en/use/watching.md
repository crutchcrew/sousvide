---
title: Watching videos
description: The player controls, quality and playback speed, chapters, captions and the transcript, SponsorBlock, comments, live chat, the queue, live streams, AirPlay and picture-in-picture.
---

Open a video from the home feed, a channel page, search results or a playlist. The page shows the
player, the video's title and actions, the queue, the description, a stream's chat and the comments.

## Player controls

The control bar has play and pause, volume, the time display, the seek bar and these buttons:

- **Autoplay** plays a related video when the video ends and nothing is next in the queue or
  playlist. It is off by default; the next item in the queue or playlist plays either way. A card
  with a five-second countdown offers the next video, with **Play now** and **Cancel**.
- **Settings** opens the menu described below. A badge on its icon shows the quality that is playing
  when it is HD or better.
- **AirPlay** and **Picture-in-picture** appear where the browser supports them.
- **Fullscreen**, which a double-click on the video also toggles.

Keyboard shortcuts work anywhere on the watch page, except while you type in a field or have a menu
or dialog open:

| Key                                        | Action                                                          |
| ------------------------------------------ | --------------------------------------------------------------- |
| Space or K                                 | Play or pause                                                   |
| J and L                                    | Jump back or forward 10 seconds                                 |
| Left and right                             | Jump back or forward by the arrow key skip (10 seconds default) |
| 0 to 9                                     | Go to 0% to 90% of the video                                    |
| Home and End                               | Go to the start or the end, or to live on a stream              |
| Ctrl (Option on macOS) with left and right | Go to the previous or next chapter                              |
| , and .                                    | Step one frame back or forward while paused                     |
| < and >                                    | Slow down or speed up                                           |
| Up and down                                | Change the volume                                               |
| M                                          | Mute or unmute                                                  |
| F                                          | Enter or leave fullscreen                                       |
| C                                          | Turn captions on or off                                         |
| /                                          | Search                                                          |
| ?                                          | Show the list of shortcuts, which is also in the settings menu  |

The **Keyboard shortcuts** [player setting](settings.md#player) turns the letter, number and
punctuation keys off. While the volume slider has focus, only Space acts on the player. While a chat
has focus, up, down, Home and End scroll it instead.

Double-tap or double-click the left or right side of the video to jump back or forward by the same
amount. Keep tapping in quick succession to keep jumping; the video shows the total jump, such as
+20 sec.
The outer 35% of the picture on each side jumps, and a single tap there still plays or pauses after a
short wait. The middle plays or pauses on one click and toggles fullscreen on a double-click. Streams
that can't seek have no side zones.

Press and hold on the video while it plays to run at 2x speed until you let go. It does not engage at a
live stream's edge.
Change the skip distance in [player settings](settings.md#player).

On a phone, with the page at the top, drag down on the title or anything below the video to hide the
rest of the page: the video moves to the middle of the screen, in either orientation. Drag up on the
black area, press Esc or use the close button to bring the page back.

## The settings menu

- **Quality** is a slider over the available resolutions, ending in Auto.
- **Playback speed** offers 0.25x to 2x in steps of 0.25.
- **Stream** switches between the available protocols (DASH, SABR or HLS), when more than one is
  offered.
- **Captions** and **Audio language** appear when the video has them.
- **Ambient light**, when available, and **Loop**, which is hidden for live streams.
- **Sleep timer** pauses the video after 10 to 60 minutes, or at the end of the video.

Your preferred quality is set in [player settings](settings.md#player). Auto chooses the quality
by itself. A separate preference applies on a cellular connection.

### Sleep timer

The timer keeps running when the queue or Autoplay moves on to the next video, and the settings menu
shows what's left. The volume fades over the last 10 seconds and is back when you play again; on an
iPhone or iPad, where a page can't change the volume, the video pauses without the fade. **End of
video** stops there even with **Loop** on, and neither the queue nor Autoplay goes on. It isn't offered
for live streams. After it stops playback, the timer is off. Reloading the page also turns it off.

## Chapters

When the video has chapters, the seek bar shows markers and its tooltip shows the chapter title. The
chapters are also listed under the description. Chapters come from the creator's description or from
YouTube's automatic chapters. Hovering the seek bar also shows a preview picture of that moment,
when the video has them.

When YouTube has replay data for the video, a graph over the seek bar shows which parts people go back
to. It appears while you hover the seek bar, focus it with the keyboard or drag it, and with the
player's controls on a touch screen. At its peak the tooltip says **Most replayed**. Live streams have
no graph.

## Captions and transcript

Choose a caption track under **Captions** in the settings menu; auto-generated tracks are listed
too. Captions are drawn over the bottom of the picture, at most two lines at a time, and move up
while the controls show. Live streams have no captions.

**Caption style**, above the tracks, sets the text size (50% to 200%), the text color (white, yellow
or cyan) and the background opacity. At 0% the text gets a dark outline instead. On a small or
portrait picture the larger sizes stop growing where the lines would no longer fit. The browser
remembers the style for every video. The native fullscreen on iPhone follows the caption settings in
iOS.

**Show transcript** in the more-actions menu below the player lists a caption track as text with
timestamps, and a language menu appears when the video has more than one track. Click a timestamp to
jump the video there. The search field narrows the list to the lines that match: it forgives one
typo per word after its first letter and ignores accents, and the words can come in any order. **Copy transcript** copies the
text, and **Download** saves the track as WebVTT (`.vtt`), SubRip (`.srt`) or plain text. The server
fetches captions and the transcript, so your browser never contacts YouTube for them.

## SponsorBlock

SponsorBlock marks sections that viewers have flagged, such as sponsor reads, self-promotion and
interaction reminders. Each category has two checkboxes in player settings:

| Checkbox    | Behavior                                                                            |
| ----------- | ----------------------------------------------------------------------------------- |
| Segment     | The category is drawn on the seek bar                                               |
| Skip button | A button appears while playback is inside the segment (a mute button for mute ones) |

With both off, the category is not used. Nothing is skipped or muted automatically. When a sponsor
segment starts, a **Skip sponsor** button appears; select it, press the right arrow key or L, or
double-tap the right side of the video to jump past the segment. A seek that lands inside a segment
offers the same button. Highlights offer a **Jump to highlight** button near the start of the video,
and exclusive-access labels show a badge. Exclusive access has no Segment checkbox, because it
labels the whole video.

Segments show on the seek bar as chapters of their own, tinted off-yellow, and hovering one names
its category. A segment that covers the edge of a creator chapter replaces that chapter boundary.
Turn on **Show segments only on hover** to keep them hidden until you hover the seek bar, focus it
with the keyboard or drag it. On a touch screen the segments show whenever the player's controls
do.

The server looks up segments, and your browser never contacts SponsorBlock. An operator can point the
server at another SponsorBlock server or turn the feature off with
[`SOUSVIDE_SPONSORBLOCK_URL`](../reference/environment-variables.md#sponsorblock). When it is off, the
SponsorBlock section disappears from player settings. Choose categories in
[player settings](settings.md#player).

## DeArrow titles

When DeArrow users voted for a better title than YouTube's, the watch page shows theirs. Select **Show
original title** next to it to see YouTube's, and again to go back. The server looks titles up, and your
browser never contacts DeArrow. Turn them off with **Use DeArrow titles** in
[player settings](settings.md#player).

## Comments

The video's comments are below the description. Sort them by **Top** or **Newest**, and open a
comment's replies under it; more load as you scroll. In a narrow window the section starts as a card
with the comment count and the top comment; select it to open the list. Comments are for reading:
you can't post, reply or like. They aren't shown during a live stream. The server fetches them, and
your browser never contacts YouTube.

## Live chat and chat replay

A live stream has a **Live chat** card in place of the comments. New messages arrive by themselves, and
the newest stays in sight until you scroll up. A past stream has a **Chat replay** card above the
comments, when YouTube kept the chat: each message appears when the video reaches the moment it was
sent, and seeking takes the chat along.

Both show YouTube's **Top chat**, the text messages and Super Chats of it, and only for reading. Select
the card's title to fold it. A folded card, or one in a hidden tab, fetches nothing, and neither does a
replay while the video is paused. The server fetches the messages and their pictures; your browser
never contacts YouTube.

## Queue and playlists

The queue sits beside the player. It shows the playlist you opened the video from, with **Shuffle**
and **Loop playlist**, behind the videos you added with **Add to queue** from a video's menu. Added
videos are kept for the browser session. Remove an item with its remove button.

The queue leaves out videos you can't watch: members-only and unavailable ones, and streams and
premieres that haven't started. **Play**, **Shuffle** and the next video pass over them, and **Add to
queue** is off for them. Opened from its own page or link, such a video says why it doesn't play.

## Live streams

A **Live** button shows whether you are at the live edge; select it to jump there. Live streams keep
a DVR window of up to 12 hours, so you can seek back. 24/7 streams are labeled **Station**. If a
live stream's URLs expire, the player reloads the stream by itself.

## AirPlay and picture-in-picture

AirPlay is offered in Safari when a video has an AirPlay stream. Choosing a receiver hands playback to
it, and ending AirPlay returns to the current position. A cast lasts at most six hours; cast again to
continue. Videos that use SABR only, or DRM, have no AirPlay stream. Picture-in-picture uses the
browser's own support.

## Actions on a video

Below the player you can like a video, save it to Watch later or to a playlist, share it, and copy
its YouTube link. The more-actions menu also has **Show transcript**, and **Not interested** and
**Don't recommend channel** when you are signed in. See [library](library.md) and
[hidden content](library.md#hidden-content).

### Dislike counts

The dislike button shows a count. YouTube no longer publishes dislikes, so the count is an estimate
from [Return YouTube Dislike](https://returnyoutubedislike.com). The server looks it up with the
video ID and nothing else, and your browser never contacts that service. Turn **Show dislikes** off
in [player settings](settings.md#player) to stop the lookup and hide the count; the button still
records your rating. An operator can use another source or turn counts off with
[`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` and `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`](../reference/environment-variables.md#youtube-dislikes),
and turning counts off removes the setting.

## Signed-out viewing

On an instance in public access mode, visitors can watch without an account. Saving, liking and
subscribing need sign-in. See [access modes](../configure/access.md#access-modes).
