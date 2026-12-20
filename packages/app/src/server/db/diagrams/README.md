# Database diagrams

Mermaid ER diagrams of the SQLite schema. Render them to SVG with `bun run mermaid` from
`packages/app`.

The `schema-*` diagrams show the schema as it is now, one area each. The source of truth is
[`../schema/`](../schema) plus the triggers in [`../../../db/migrations/`](../../../db/migrations).
Update the matching diagram when a migration changes a table.

| Diagram                                      | Tables                                                                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`schema-accounts.mmd`](schema-accounts.mmd) | `users`, `user_avatars`, `sessions`, `refresh_tokens`, `api_tokens`, `invites`                                                                                    |
| [`schema-library.mmd`](schema-library.mmd)   | `channels`, `videos`, `video_details`, `subscriptions`, `playlists`, `playlist_videos`, `video_ratings`, `import_warmups`, `job_leases`                           |
| [`schema-feed.mmd`](schema-feed.mmd)         | `feed_recommendation_pools`, `feed_recommendations`, `feed_events`, `feed_metrics_daily`, `feed_feedback`, `hidden_videos`, `hidden_channels`, `aislist_channels` |
| [`schema-comments.mmd`](schema-comments.mmd) | `comments`, `comment_lists`, `comment_list_items`                                                                                                                 |

Each diagram draws a table from another area only by its key, as a link target. Relationships are
drawn only for real foreign keys; columns marked "no FK" hold ids without one.

`current.mmd`, `proposed.mmd` and `invidious.mmd` belong to the historical [`../PLAN.md`](../PLAN.md)
and are not kept up to date.
