---
title: YouTube connectivity
description: Why YouTube may block a server address, and why sousvide pins its upstream traffic to IPv4.
---

YouTube can block or challenge a server's outbound IP. Datacenter addresses can encounter this even
when playback works from a residential connection. A residential address is no guarantee of access,
and sousvide cannot guarantee that a hosting provider's IP will work.

IPv6 is not a workaround in the current playback path. sousvide pins its shared upstream transport
to IPv4 so the player request and media requests use the same address: Google video URLs are tied
to the IP that requested them. This prevents stalls caused by switching between IPv4 and IPv6; it
does not remove an IP block. The playback path needs working outbound IPv4 even on a dual-stack
host.

## How to tell whether YouTube is blocking your server

Look for these signs:

- **A watch page says "YouTube is blocking this server".** The server received YouTube's bot check
  ("Sign in to confirm you're not a bot") for the video. The player API answers `503` with
  `blocked`. The page says this usually clears up on its own within a few hours.
- **A banner says "YouTube is unreachable right now. Showing saved data."** The browsing circuit
  is open after repeated failures. The log has `[upstream] <name>: open (<n> failures)`
  when it opens and a line for each state change after that. `/readyz` reports `upstreams` as false
  while the browse or player circuit is open; use the [metrics token](../operate/monitoring.md)
  to see the details.
- **A feed says "This feed may be out of date."** The RSS circuit is open or waiting for a
  successful probe. Saved videos remain available on Home, Subscriptions and Live.
- **Administrators see "YouTube changed: <check> parser(s) failing".** A canary check that runs
  hourly found a response it can no longer parse, and the log has `[canary] <check>: shape changed`.
  That points to a change at YouTube rather than to your IP.

To check that the host can reach YouTube over IPv4 at all, run this on the server:

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

A `200` means outbound IPv4 HTTPS works. It does not prove that YouTube will serve video to the
address, because the bot check is applied to the player requests.

## What to do

1. Wait a few hours and try again; blocks often clear by themselves.
2. Make sure outbound IPv4 works and that nothing on the host sends your server's traffic out of
   different addresses.
3. Move the server to another network or address, for example from a datacenter to a home
   connection. Neither is guaranteed to work.
4. Upgrade to the [newest release](../operate/upgrades.md) if the canary reports a parser change.
5. Ask for help with the log lines above; see [playback problems](playback.md#reporting-a-problem).
