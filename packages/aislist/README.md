# @sousvide/aislist

The AiSList channel list as data: YouTube channels that the community
[AiSList](https://github.com/Override92/AiSList) confirms publish AI-generated content. Sousvide keeps
these channels out of its recommendations (home feed, up next, popular and trending); subscriptions,
search, channel pages and direct video links are unaffected.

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
