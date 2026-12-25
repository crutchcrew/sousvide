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
   connection, or [send its YouTube traffic through a proxy](#running-on-a-cloud-address). Neither
   is guaranteed to work.
4. Upgrade to the [newest release](../operate/upgrades.md) if the canary reports a parser change.
5. Ask for help with the log lines above; see [playback problems](playback.md#reporting-a-problem).

## Running on a cloud address

YouTube shows its bot check to many cloud and datacenter addresses. If your server runs on one, you
can send its YouTube traffic out through an HTTP proxy that has a different address. This is
optional: sousvide connects directly unless you set a proxy.

Set `SOUSVIDE_YOUTUBE_PROXY` to an HTTP proxy that supports CONNECT. Every request to Google and
YouTube hosts then leaves through it: metadata, playback, media, captions, images and channel feeds.
SponsorBlock, Return YouTube Dislike and the AiSList download stay direct.

The proxy has to send all of that traffic from one address. Google video URLs only work from the
address that asked for them, so a proxy that alternates between addresses, or between IPv4 and IPv6,
breaks playback.

With a proxy set, Google sees the proxy's address on those requests instead of your server's.
sousvide hands the proxy each host name, so the proxy looks it up. What the proxy reveals in turn,
such as DNS lookups it makes from your network, depends on the proxy. If the proxy is down, the
requests fail: sousvide does not fall back to a direct connection.

The IPv4 requirement and the `curl -4` check above are about a direct connection. To test the path
through the proxy, run this where the proxy is reachable:

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Address rotation

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` is for a proxy that can change its address. When a video's
metadata or player request gets the bot check, sousvide POSTs to that URL and waits up to 45 seconds.
A 2xx answer means the proxy has a new address.

sousvide then starts over what belonged to the old address: its YouTube clients, with a new visitor
identity, and the stream URLs it had kept. It tries the failed request once more. If that also
fails, you see the usual error. A new address does not guarantee that YouTube accepts it.

- The bot check asks for a new address, and so does a search that Google answers with its "Sorry..."
  page. A private or age-restricted video does not.
- Requests that fail at the same time share one rotation.
- Rotations are at least 60 seconds apart and at most three in any 30 minutes. Later ones are skipped.
- Searches get at most one of those three, and only when nobody has opened or played a video through
  the instance for 15 minutes, because a rotation can stop videos that are playing. Until then, a refused search
  shows the usual error. The 15 minutes also start over when sousvide restarts. If someone is always
  watching, search stays refused until playback stops or you change the proxy's address yourself.
  Restart sousvide after that, because it keeps stream URLs of the old address.
- A rotation for the bot check does not wait: a video that was already playing may stop, because its
  stream URLs belong to the old address. After any rotation, so may a video that was paused for longer
  than 15 minutes. Reload the page.
- Each rotation writes a `[youtube-proxy] rotation result=...` log line with its reason and counts in
  `sousvide_youtube_proxy_rotations_total` by `result` (`ok`, `failed` or `skipped`). While
  rotations are skipped for the same cause, only the first one is logged.

### The WARP sidecar

`compose.yaml` has a `warp` service, commented out, that runs Cloudflare WARP as such a proxy and
answers the rotation URL. On a rotation it reconnects WARP. If the address stays the same, it
registers a new WARP identity and connects again. The
[Docker guide](../install/docker.md#optional-warp-sidecar) shows how to turn it on and what it
needs. Cloudflare sees the traffic that goes through WARP, and its
[terms](https://www.cloudflare.com/application/terms/) apply.

WARP's addresses are shared, and YouTube refuses some of them for hours. If the bot check stays after
several rotations, look at the address in the sidecar's log. An address without colons is an IPv4 one,
which YouTube refuses much more often: see the Docker guide for how to get IPv6.
