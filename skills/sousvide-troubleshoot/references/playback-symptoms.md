# Playback symptoms

Distilled from playback debugging; findings are dated and YouTube changes often. Browser console or player message on the left, probable cause and what to check on the right.
Only the server side can be checked from a deployment; the repository's developer probes need a
source checkout.

| Symptom                                                     | Likely cause                                                                                   | Check                                                                                                                               |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Delaying next requests by N seconds`                       | The SABR path is in use (the first-choice client was refused, or the video is live)            | Informational on its own; if playback also stops, see the next rows                                                                 |
| Stops after about 60 s, `streamProtectionStatus: 2`         | PO token missing or rejected                                                                   | `[po-token]` lines in the server log; `/readyz` (needs `SOUSVIDE_METRICS_TOKEN`) for the minter state; update to the newest release |
| `GET /player/<id>` 502 with `[po-token] ...` in the log     | BotGuard or challenge change upstream                                                          | Restart once, then update; report with version and log lines if it persists                                                         |
| `Empty response with no redirect information`               | Format mismatch or unhandled backoff                                                           | Update; report with a video id                                                                                                      |
| Many 503 on `videoplayback`, then a redirect, ~15 s stalls  | Requests leaving from different IP addresses (googlevideo URLs are bound to the requesting IP) | Server egress must be one stable IPv4 address; no second proxy or split routing in front of upstream                                |
| Spinner forever with no `/player/proxy` requests            | Tab hidden (MediaSource never opens) or a script load failure                                  | Visible tab; browser console; proxy blocking static assets                                                                          |
| Live: `Playback failed (Shaka 1002)`, retries never succeed | The URL set is dead (6 h expiry, or the host resets connections)                               | Newer releases reload the playback automatically; look for `[player] live requests fail, reloading playback` in the browser console |
| Live HLS stalls at ~894 s with no 403                       | Root cause not fully determined; DASH is preferred for live                                    | Update; report the video id                                                                                                         |
| 401 on `/player/*`                                          | Private mode and not signed in, or an expired anonymous ticket                                 | Sign in; reload the watch page                                                                                                      |
| 429 on `/player/proxy`                                      | Per-user stream/bandwidth limits                                                               | 6 concurrent streams, burst 120 then 4/s, `SOUSVIDE_PROXY_DAILY_BYTES` per UTC day                                                  |
| 413 on `/player/proxy` POST                                 | Body over 1 MiB                                                                                | Should not happen with the stock client; check for a proxy rewriting bodies                                                         |

Server log tags: `[sabr]` unusual SABR responses, `[proxy]` upstream failures, `[limit]` throttling,
`[po-token]` token minter, `[playback-diag]` opt-in client events (up to 500 kept in memory).

## Cloud server bot checks

A watch page that says YouTube is blocking the server (`503 blocked`, "Sign in to confirm you're not
a bot") usually means a cloud address. An optional proxy gives sousvide another address: uncomment
the `warp` service, its `depends_on` and its volume in `compose.yaml`, and set
`SOUSVIDE_YOUTUBE_PROXY=http://warp:1080`, `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL=http://warp:1081/rotate`
and `WARP_ACCEPT_TOS=yes` in `.env` (the operator accepts
[Cloudflare's terms](https://www.cloudflare.com/application/terms/)). A home connection needs none
of this unless the operator wants to keep its address from Google.

On a bot check sousvide asks the sidecar for a new address, starts its InnerTube clients over and
retries once. Rotations are single-flight, at least 60 seconds apart and at most three per 30
minutes. Read `[youtube-proxy] rotation` log lines and `sousvide_youtube_proxy_rotations_total` by
`result`. A new address can still get the bot check, and a video that was playing may need a reload.
