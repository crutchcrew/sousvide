# Parity fixtures

The engine's auth, network and limit modules port TypeScript from `packages/app`. These fixtures
pin them to it: every expected value here was computed by the app's own modules, and the Rust
tests in `engine/tests/parity/` must agree with every case.

## Regenerating

After changing either side, from the repository root (with `bun install` done):

```sh
bun engine/tests/fixtures/generate.ts
cd engine && cargo test --locked --test parity
```

Never edit the JSON by hand. The generator is deterministic: it fixes `Date.now()` (every fixture
starts at 2026-06-01T00:00:00Z), seeds the one random session id, and formats its output with the
repository's formatter, so an unchanged app writes byte-identical files.

`gen/environment.ts` sets the environment the app's config reads (`SOUSVIDE_ACCESS=public`,
`SOUSVIDE_TRUST_PROXY=10.0.0.0/8`, `SOUSVIDE_PROXY_DAILY_BYTES=1000`, an in-memory database) before
any app module loads. The engine has no `node_modules`, so `tsconfig.json` maps `jose`, `arktype`
and `astro` to the app's copies, for Bun at run time and for the type-aware lint.

## What each fixture covers

| Fixture               | App modules                                                                                     | Rust                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `access-tokens.json`  | `tokens.ts` (`jose` `jwtVerify`), rotation, revocation, 67 forged tokens                        | `auth::access`, `auth::identity`                           |
| `secrets.json`        | the config schema (`SOUSVIDE_AUTH_SECRETS`, `_TRUST_PROXY`, `_PROXY_DAILY_BYTES`), `secrets.ts` | `auth::secrets`, `net::client_addr`, `limits::proxy_quota` |
| `tickets.json`        | `tickets.ts`: signing, verifying, renewing, forged tickets                                      | `auth::ticket`                                             |
| `signed-urls.json`    | `signed-urls.ts`, `airplay-urls.ts`, `invidious/media-urls.ts`                                  | `auth::signed_url`, `auth::media_url`                      |
| `client-address.json` | `clientIp` (13 trust lists × 11 peers × 21 `X-Forwarded-For`), keys, `closedResponse`           | `net::client_addr`                                         |
| `limits.json`         | `createRateLimiter` scenarios, `LIMITS`, the 429, one ordered gate sequence                     | `limits::*`, `auth::ticket_gate`                           |
| `identity.json`       | `bearer.ts`, the Invidious credential paths, Basic, `SID`, Astro's cookie parser                | `auth::identity`                                           |

The gate sequence in `limits.json` replays the anonymous budget, the proxy gate, stream slots and
the daily byte budget on one shared limiter, with the log lines each step wrote.

## Known differences

- **JSON the app accepts and the engine refuses.** `JSON.parse` reads `1e400` as `Infinity` and
  keeps a lone surrogate escape (`"\ud800"`); `serde_json` rejects both. Only a payload signed
  with the instance's own secret reaches that parse, and the app only signs plain
  `{ sid, sub, iat, exp }`, so neither can happen. The engine refuses where Bun would accept. The
  test asserts this explicitly.
- **Sharding.** With one shard the limiter replays every scenario exactly, sweeps and caps
  included. The default 16 shards apply the caps and sweeps per shard and keep a key in its group's
  shard, so they agree on the scenarios under the default caps where each key has one group. Every
  key the app builds has that property.
- **Revocation.** The app's revoked-session set is per process. The engine must read
  `sessions.revoked_at` through `SessionStore` (see `src/auth/store.rs`). The fixture's revoked
  session only exercises the store.
