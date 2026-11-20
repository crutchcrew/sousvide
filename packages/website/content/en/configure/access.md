---
title: Access and accounts
description: Choose who can browse and who can register, create invites and manage admins from the command line.
---

Access and registration are separate settings. Restart the service after changing either. See
[environment variables](../reference/environment-variables.md) for how to pass environment variables.

## Access modes

| `SOUSVIDE_ACCESS`   | Behavior                                                                                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private` (default) | Browsing and playback require sign-in. Sign-in, signup, health checks and static assets remain reachable; signed AirPlay URLs carry their own credentials. |
| `public`            | Visitors can browse and watch without an account. Personal data and account changes still require sign-in.                                                 |

Private mode redirects anonymous page visitors to sign-in and returns 401 for protected APIs,
player and image requests. In public mode, signed-out like and subscribe buttons link to sign-in.
Anonymous playback requires short-lived signed tickets that a watch page issues, so a signed-out
visitor can only play videos they opened on the instance.

Public mode relays video for anonymous visitors through your server. Plan for its bandwidth and
[rate limits](../operate/limits.md). A private playlist remains private in either
mode; public and unlisted playlists allow anonymous viewers only in public mode.

## Documentation access

The instance documentation at `/docs` has its own switch, `SOUSVIDE_PUBLIC_DOCS`, independent of the access mode.
By default only admins can read it, even on a `public` instance: signed-out visitors are sent to
sign-in, and signed-in users who are not admins get a 404. With `SOUSVIDE_PUBLIC_DOCS=true` everyone can read
`/docs`, `/llms.txt` and `/llms-full.txt`, signed out included, and nothing else opens up. See
[endpoints](../reference/endpoints.md#docs).

## Registration and the first admin

| `SOUSVIDE_REGISTRATION` | Behavior after the first account                                        |
| ----------------------- | ----------------------------------------------------------------------- |
| `open`                  | Anyone can register.                                                    |
| `invite` (default)      | Registration needs an unused, unexpired invite code.                    |
| `closed`                | New registrations are disabled, including registrations with an invite. |

On an empty instance, the first account can register **without an invite in every registration
mode**, including `closed`, and becomes the admin. Keep the server reachable only by you until you
have opened `/signup` and created that account. Then expose it using the
[reverse proxy guide](../install/reverse-proxy.md).

## Invites and the admin CLI

Invites are six-letter codes (the letters `A–Z` without `I` and `O`; capitals don't matter). Each is
single-use, expires after 72 hours, and is stored only as a keyed hash (HMAC-SHA-256 with a key derived
from your auth secret), so a copy of the database can't be used to guess codes. At most 20 invites can
be active at once; wait for one to be used or to expire before creating more. Give the printed code
privately to the person registering, who enters it, or opens the link, on the signup page. Create a
new code if one expires or is used.

Six letters are far easier to guess than a 128-bit token, so the limits carry the protection. Checking
a code and registering with one share a budget of 5 tries per client address, refilled at 10 per hour,
and the whole instance accepts at most 100 six-letter tries per hour. That cap stops a guesser spread
over many addresses, but it also means someone who burns through it can pause invite sign-ups for up
to an hour (the server logs a warning when it trips). Existing users, open registration and the first
account are not affected. These limits are in memory, so a restart resets them. See
[rate and size limits](../operate/limits.md).

Invites are keyed with the instance's auth secret, so the admin CLI needs the same `SOUSVIDE_AUTH_SECRETS`, or
the same `SOUSVIDE_DATA_DIR` holding `auth-secret`, as the running server. It refuses to create an invite
without one rather than generate a secret the server wouldn't know.

If you move from the generated `auth-secret` file to `SOUSVIDE_AUTH_SECRETS`, or rotate the secrets, keep the
old secret in the `SOUSVIDE_AUTH_SECRETS` list (after the new one, which signs) for as long as invites or
sessions made with it must stay valid: unused six-letter invites for up to 72 hours, signed-in
sessions until they expire. Without it they stop working. Read the secret from the file yourself and
don't paste it into tickets, logs or shell history.

For the repository's Compose service:

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

For a container named `sousvide` started with `docker run`:

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

From source, run in `packages/app` with the same environment and database path as the server:

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` makes an existing user an admin. The running server notices within five minutes.
`reset-password` prints a random temporary password and revokes all that user's sessions and API
tokens (connected apps). Send the password privately and have the user change it after signing in.
A running server still accepts an access token it already issued for up to ten minutes, so a
signed-in browser is signed out when that token expires; it also completes a TV sign-in the user
approved in the last ten minutes, and accepts a cached API token or password for up to five.
Restart the server to end them at once. There is no email recovery step.
Usernames passed to these commands are trimmed and converted to lowercase.

The CLI operates directly on `SOUSVIDE_DATABASE_PATH`; it does not call the web server. A wrong database path
can create a separate empty database. Source runs must also use the same `SOUSVIDE_DATA_DIR` and
`SOUSVIDE_AUTH_SECRETS` as the server for password resets. Container exec commands inherit the container's
environment and persistent volume. Run the CLI as the service user so generated files retain the
correct ownership.

The last admin cannot delete their account; promote another user first.
