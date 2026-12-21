---
title: Playback problems
description: What the common playback symptoms mean, how to read the server log and how to send playback diagnostics.
---

This page covers the problems a user or operator can act on.

## How playback is served

The browser asks the server for a video. The server asks YouTube and returns the stream details, and
the browser then fetches the media through the server, so it never contacts Google. Videos default to
SABR, which needs a proof-of-origin (PO) token that the server generates. Since 2026-12-19, direct
VISIONOS URLs return 403 past about 60 seconds of media without a PO token. Direct streams remain for
live/DVR, explicit DASH/HLS choices and SABR failure fallback. The player switches direct DASH to SABR
on the first media 403, once per video.

## Symptoms

| Symptom                                                         | Likely cause                                                    | What to do                                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| DASH stops at about 0:59 with upstream 403 on direct URLs       | VISIONOS needs a PO token past 60 seconds                       | SABR is the default; the player switches to SABR on the first direct media 403. Upgrade if it persists.    |
| Playback stops after about a minute on a SABR video             | The PO token is missing or rejected                             | Look for `[po-token]` lines in the server log. Upgrade to the newest release and report it if it persists. |
| Many failed media requests, then a stall of about 15 seconds    | Playback requests leave your server from different IP addresses | Keep outbound IPv4 working; see [YouTube connectivity](connectivity.md).                                   |
| The player reports an error, with `[po-token]` lines in the log | YouTube changed its challenge                                   | Upgrade to the newest release and report it if it persists.                                                |
| The player spins forever and no media requests appear           | The browser tab was hidden, or the player code failed to load   | Bring the tab to the foreground and reload the page.                                                       |
| A live stream shows an error or spins and never recovers        | The stream's URLs expired or their host resets connections      | The player reloads the playback by itself. If it does not recover, reload the page.                        |
| Every video fails from one server                               | YouTube blocks or challenges the server's IP address            | See [YouTube connectivity](connectivity.md).                                                               |

## Read the server log

The server logs unusual playback events with these prefixes:

- `[sabr]`: unusual SABR responses.
- `[proxy]`: upstream failures while relaying media.
- `[limit]`: throttling, from the [rate and size limits](../operate/limits.md).
- `[po-token]`: problems with the proof-of-origin token minter.
- `[playback-diag]`: events sent by browsers that opted in to diagnostics.

The first three and `[po-token]` are always logged. Filter them with:

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Send playback diagnostics

Turn on **Settings → Player → Send playback diagnostics** to send stall and streaming events to your
server. It is off by default. Each batch has a playback session ID, the video ID, the protocol and the
browser's user agent, with no video URLs, tokens or cookies. Each upload may contain up to 500 events
and is capped at 64 KB. Turning the setting off rejects further uploads; reload an
open player to stop it collecting events.

## Reporting a problem

Include the release version (shown by `/healthz`), the video ID, whether it is a live stream, and the
relevant log lines. Do not paste tokens or secrets. See
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md) for where to ask.
