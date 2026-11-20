DROP INDEX IF EXISTS `feed_events_skipped_channels`;--> statement-breakpoint
CREATE INDEX `feed_events_skipped_channels_clicked` ON `feed_events` (`userId`,`source`,`channelId`,`shownAt`,`clickedAt`);--> statement-breakpoint
CREATE INDEX `feed_events_source_ctr` ON `feed_events` (`userId`,`source`,`shownAt`,`clickedAt`);--> statement-breakpoint
CREATE INDEX `videos_channel_type_published_at` ON `videos` (`channelId`,`type`,`publishedAt`);
