---
title: Admin CLI
description: The commands that create invites, promote users and reset passwords, from source and from the Docker image.
---

The admin CLI manages an instance from the command line. It has three commands. It works directly
on the database at `SOUSVIDE_DATABASE_PATH`; it does not call the web server.

## Running the CLI

The Docker image includes `sousvide-admin`. For the repository's Compose service:

```sh
docker compose exec sousvide sousvide-admin <command>
```

For a container named `sousvide` started with `docker run`:

```sh
docker exec sousvide sousvide-admin <command>
```

From source, run it in `packages/app` with the same environment and database path as the server:

```sh
bun run admin -- <command>
```

Container commands inherit the container's environment and persistent volume. Run the CLI as the
service user so generated files keep the correct ownership. A wrong `SOUSVIDE_DATABASE_PATH` can create a
separate, empty database. Source runs must also use the same `SOUSVIDE_DATA_DIR` and `SOUSVIDE_AUTH_SECRETS` as the
server for password resets.

Without a command, or with an unknown one, the CLI prints its usage and exits with status 1. It also
exits with status 1 when a user does not exist or no username is given.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Prints a single-use six-letter invite code that is valid for 72 hours. The code is shown once; only a
keyed hash is stored. At most 20 invites can be active at once; the command fails when that many are
unused and unexpired. Give the code privately to the person registering, who enters it on the signup
page. `--link` prints the signup link with the code instead (for example
`https://sousvide.example/signup?invitation=ABCDEF`); it needs `SOUSVIDE_PUBLIC_ORIGIN`. Create a new code if
one expires or is used. Invites matter when `SOUSVIDE_REGISTRATION` is `invite`, the default.

The command needs the instance's auth secret, `SOUSVIDE_AUTH_SECRETS` or the `auth-secret` file in `SOUSVIDE_DATA_DIR`,
because the hash is keyed with it. Without one it exits with status 1 instead of creating a secret the
server wouldn't know. See [access and accounts](../configure/access.md#invites-and-the-admin-cli).

## promote

```sh
sousvide-admin promote <username>
```

Makes an existing user an admin. A running server notices within five minutes.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Sets a random temporary password, prints it and revokes all of that user's sessions and API
tokens (connected apps). Send the password privately and have the user change it after signing in.
A running server still accepts an access token it already issued for up to ten minutes, so a
signed-in browser is signed out when that token expires; it also completes a TV sign-in the user
approved in the last ten minutes, and accepts a cached API token or password for up to five.
Restart the server to end them at once. There is no email recovery step.

## Usernames

Usernames given to `promote` and `reset-password` are trimmed and converted to lowercase.

## Related

- [Access and accounts](../configure/access.md): registration modes and the first admin.
- [Environment variables](environment-variables.md): `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` and `SOUSVIDE_AUTH_SECRETS`.
