# @sousvide/aislist

The AiSList channel list as data: YouTube channels that the community
[AiSList](https://github.com/Override92/AiSList) confirms publish AI-generated content. Sousvide keeps
these channels out of its recommendations (home feed, up next, popular and trending); subscriptions,
search, channel pages and direct video links are unaffected.

The package has two parts:

- `src`, `data` and `scripts`: the committed CSV that instances download, its loader and its refresh.
- `worker`: a Cloudflare Worker that serves the list as JSON and keeps it up to date by itself. No
  instance reads it yet.

## Worker

`GET https://aislist.crutchcrew.org/v1/blocklist.json` answers:

```json
{
	"name": "AiSList",
	"homepage": "https://aisloplist.com",
	"source": "https://github.com/Override92/AiSList",
	"license": "CC BY-NC 4.0",
	"updatedAt": "2026-12-25T11:30:04.120Z",
	"count": 90578,
	"channelIds": ["UC---VSS6clgbT9mXRPqzzZA"]
}
```

`updatedAt` is when the list last changed. The response has an `ETag`; send it back as `If-None-Match`
to get a 304 while the list is the same.

The ids come from
[`aislist_blocklist_channelids.txt`](https://github.com/Override92/AiSList/blob/main/AiSList/aislist_blocklist_channelids.txt),
where AiSList resolves the handles of its blocklist itself. It regenerates the file at 03:00, 11:00 and
19:00 UTC, so the Worker checks at 03:30, 11:30 and 19:30 and keeps the JSON in Workers KV. When
AiSList is unreachable, or its list has fewer than 1,000 channels or is more than 10% shorter than the
stored one, the refresh fails and the stored list stays.

```sh
cd packages/aislist
bun run dev       # http://localhost:8787, refresh with /__scheduled?cron=30+3,11,19+*+*+*
bun run deploy    # needs `bunx wrangler login`, or CLOUDFLARE_API_TOKEN
```

- **First deploy:** Wrangler creates the KV namespace and writes its id to `wrangler.jsonc`; commit
  that. The first request answers 503 and fetches the list, and the next one a minute later has it.
- **After a real drop of more than 10%:** delete the stored list, and the next request fetches the new one:
  `bunx wrangler kv key delete --remote --binding LISTS v1/blocklist.json`.
- **Plan:** a refresh that finds a new list takes about 11 ms of CPU time on an Apple silicon Mac. The
  free plan allows 10 ms and tolerates infrequent overruns. If the Worker's metrics show
  `Exceeded CPU limit`, it needs the paid plan.

## Data

`data/aislist.csv` has the header `handle,channelId` and one row per upstream blocklist entry, in
upstream order. The first column is the upstream entry verbatim (a handle such as `@name`, or a bare
`UC…` channel id). The second column is the resolved channel id, empty while a handle is unresolved.
Only the high-confidence blocklist is used, not the warnlist.

A running instance downloads the committed file from `AISLIST_CSV_URL` once a day, so the file on
`main` is what instances use. `loadAislist` in `src/index.ts` does the download. An instance with no
list yet passes `fallback: true`, so a failed download returns the copy bundled with the package and
the instance filters from its first day. Without it, a failed or truncated download throws and the
stored list stays.

## Licence

The list is licensed [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): attribution
required, non-commercial use only. See `data/LICENSE`. The package code is covered by the repository
licence; the data is not. Do not ship the list in a commercial offering.

## Refreshing

The `AiSList refresh` workflow (`.github/workflows/aislist.yml`) runs daily and opens a pull request
when the list changes. To run it by hand from the repository root:

```sh
bun packages/aislist/scripts/update.ts            # resolves at most 300 new handles through YouTube
bun packages/aislist/scripts/update.ts --max-lookups 1000
```

Handles resolve in this order: a bare id, the existing CSV row, the
[theSiegs/aislist-channel-ids](https://github.com/theSiegs/aislist-channel-ids) mirror, then a lookup
of the channel page on YouTube. A failed lookup stays empty and is retried on the next run.
