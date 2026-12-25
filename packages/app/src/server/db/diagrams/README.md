# Database diagrams

Mermaid ER diagrams of the SQLite schema. Render them to SVG with `bun run mermaid` from
`packages/app`.

The `schema-*` diagrams show the schema as it is now, one area each. The source of truth is
[`../schema/`](../schema) plus the triggers in [`../../../db/migrations/`](../../../db/migrations).
Update the matching diagram when a migration changes a table.

| Diagram                                      | Tables                                                                                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`schema-accounts.mmd`](schema-accounts.mmd) | `users`, `user_avatars`, `sessions`, `refresh_tokens`, `api_tokens`, `invites`                                                                                                                |
| [`schema-library.mmd`](schema-library.mmd)   | `channels`, `videos`, `video_details`, `subscriptions`, `subscription_groups`, `subscription_group_channels`, `playlists`, `playlist_videos`, `video_ratings`, `import_warmups`, `job_leases` |
| [`schema-feed.mmd`](schema-feed.mmd)         | `feed_recommendation_pools`, `feed_recommendations`, `feed_events`, `feed_metrics_daily`, `feed_feedback`, `hidden_videos`, `hidden_channels`, `aislist_channels`                             |
| [`schema-comments.mmd`](schema-comments.mmd) | `comments`, `comment_lists`, `comment_list_items`                                                                                                                                             |

Each diagram draws a table from another area only by its key, as a link target. Relationships are
drawn only for real foreign keys; columns marked "no FK" hold ids without one.

## Subscription groups in backups

No import or export carries `subscription_groups` yet. This is the mapping they would need. In all of
them a group with a name the account already has gains channels and loses none, as playlists merge by
title, and the groups go in after the subscriptions they refer to.

- **TubeHaus import.** A `tubehaus-backup` lists `groups: [{ name, channels: [UC…] }]`. `name`,
  trimmed and cut at 100 characters, becomes `subscription_groups.name`; same-named groups become one, and
  one without a name is skipped. Each entry of `channels` becomes a member row if the account
  subscribes to it once `subs` is imported, and is skipped otherwise: a group never adds a
  subscription. With Subscriptions unticked, only channels already subscribed to are left.
- **sousvide backup** (#136). A list beside `subscriptions`, `subscriptionGroups: [{ name, channelIds }]`,
  belonging to the Subscriptions section. Ids stay out: they mean nothing on another instance.
  Ungrouped needs no entry. An older reader ignores the added list, so the version stays 1.
- **Other exports.** NewPipe's database has `feed_group` (`name`, `icon_id`, `sort_order`) and
  `feed_group_subscription_join`, which hold the same many-to-many groups, and FreeTube's profiles
  could hold one group each. The TubeHaus export is Invidious JSON, which has no place for groups;
  neither do Takeout and OPML. Piped keeps them in a file of their own, `channel_groups.json`, beside
  the subscriptions and playlists files we write.

`current.mmd`, `proposed.mmd` and `invidious.mmd` belong to the historical [`../PLAN.md`](../PLAN.md)
and are not kept up to date.
