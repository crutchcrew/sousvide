---
title: Rate and size limits
description: Per-route rate limits, upload size limits and sign-in lockouts, and what the numbers apply to.
---

Limits are per process and in memory (a restart resets them). Buckets are keyed by client IP, or by
user for signed-in routes; see [proxy configuration](../reference/environment-variables.md#public-url-proxies-and-https)
for how the IP is found. Over a limit, JSON routes answer `429` with `Retry-After`; the sign-in and
registration forms redirect back with an error. See the
[limit definitions](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Route                 | Limit                                                                                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in               | 5 per minute per IP and username, 30 per minute per IP (password change and account deletion share these limits and the lockouts below); IPv6 also 20 per minute per /48 and username and 120 per minute per /48                                                                               |
| Registration          | 3 per hour per IP                                                                                                                                                                                                                                                                              |
| Invitations           | Checking a code and registering with one share 5 tries per IP, refilled at 10 per hour (IPv6 also 20, refilled at 40 per hour, per /48); they also count against 100 per hour for the whole instance, and a warning is logged when that is used up                                             |
| TV pairing            | New codes: burst of 10, then 1 per minute, per IP (IPv6 also a burst of 40, then 4 per minute, per /48). Looking up, approving or declining a code: burst of 10, then 1 per 10 seconds, per user and per IP. A TV polling sooner than every 5 seconds is told to slow down                     |
| Search                | burst of 30, then 1 per 2 seconds, per user (per IP if signed out)                                                                                                                                                                                                                             |
| Live chat and replay  | burst of 30, then 1 per second, per user (per IP if signed out)                                                                                                                                                                                                                                |
| Watch-progress writes | burst of 60, then 1 per second, per user; body at most 1 KiB                                                                                                                                                                                                                                   |
| Imports               | history, file export and Takeout uploads 200 MiB (streamed to disk); subscription and playlist files 5 MiB each; playlist batch 50 MiB plus 64 KiB multipart overhead; at most 50,000 history entries per user (newest kept), two history imports at once (503 with Retry-After: 30 when busy) |
| Avatar upload         | 2 MiB, refused while the body streams in; the stored image is re-encoded to WebP                                                                                                                                                                                                               |
| Gravatar import       | 10 per hour per user; the server reads at most 2 MiB from gravatar.com, with a 5 s timeout                                                                                                                                                                                                     |
| Player resolves       | burst of 20, then 1 per 3 seconds, per user (per IP if signed out)                                                                                                                                                                                                                             |
| Player proxy          | burst of 120 requests, then 4 per second; 6 concurrent video streams and `SOUSVIDE_PROXY_DAILY_BYTES` per day per user (per IP if signed out); POST body at most 1 MiB                                                                                                                         |
| AirPlay and HLS       | burst of 500 requests, then 4 per second, per IP, for the signed HLS that AirPlay receivers and the native apps in development fetch; the stream and byte limits of the player proxy apply too                                                                                                 |
| Anonymous pages       | Public mode only, signed-out visitors, `/watch`, `/playlist`, `/@handle`, `/shorts`: burst of 30, then 1 per 2 seconds per client, and burst of 120, then 2 per second for all anonymous clients together. Over it: `429` with `Retry-After`                                                   |
| Anonymous images      | Public mode only, signed-out visitors, `/_image`: burst of 300, then 5 per second per client, and burst of 1000, then 20 per second for all anonymous clients together. Over it: `429`                                                                                                         |

Rate-limit and lockout tables are capped at 50,000 entries. An entry that is still limiting is never
evicted: when the table is full of active entries, a new client or username is refused for a few
seconds until one goes idle, so a flood of addresses (an IPv6 /48 holds 65,536 /64s) can't reset
anyone's counters. In the rate-limit tables, each network (an IPv6 /48, or one IPv4 address) or
signed-in user may hold at most 1,000 entries, so one network can't fill a table for everyone else.
The sign-in lockout table has only the overall 50,000-entry cap.

Beyond the rate limit, sign-in has two lockout layers (unknown usernames behave the same, so neither
reveals which exist; both answer like a rate limit):

- **Per username and client.** A username that fails to sign in 10 times within 15 minutes from one
  client (IPv6 counted per /64) is locked for that client: 30 seconds, doubling with each further
  failure up to 15 minutes. A successful sign-in clears it. Another IP is not affected, so one
  attacker can't lock the real user out.
- **Per username, all clients.** Above 100 failures in 15 minutes across every IP, the username
  accepts one attempt per 5 seconds from any client that hasn't signed in to it before. A client
  that has signed in to it in the last 30 days is never slowed. Those successful pairs are kept in
  memory only, so a restart forgets them until the owner signs in again.

Failed sign-ins are logged for fail2ban; see [failed sign-ins and fail2ban](monitoring.md#failed-sign-ins-and-fail2ban).
