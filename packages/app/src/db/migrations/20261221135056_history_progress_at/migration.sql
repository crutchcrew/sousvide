ALTER TABLE `playlist_videos` ADD `progressAt` integer;
--> statement-breakpoint
-- Before positions had their own timestamps, the last watch was the only date available.
UPDATE `playlist_videos` SET `progressAt` = `addedAt` WHERE `progress` IS NOT NULL;
