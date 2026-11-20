-- Hand-edited (docs/api-redesign.md, Lane A step 2). drizzle-kit generated `ADD rank text NOT NULL`,
-- which SQLite refuses on a table with rows, and nothing to fill it. The table is rebuilt instead:
-- `rank` replaces `position`, filled in display order. A rebuild drops what drizzle can't declare, so
-- this writes back `WITHOUT ROWID` and the four triggers of `20261004121830_init` and
-- `20261019225857_video_ratings`, unchanged.
CREATE TABLE `__new_playlist_videos` (
	`playlistId` text NOT NULL,
	`videoId` text NOT NULL,
	`rank` text NOT NULL,
	`addedAt` integer NOT NULL,
	`progress` integer,
	CONSTRAINT `playlist_videos_pk` PRIMARY KEY(`playlistId`, `videoId`),
	CONSTRAINT `fk_playlist_videos_playlistId_playlists_id_fk` FOREIGN KEY (`playlistId`) REFERENCES `playlists`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_playlist_videos_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`)
) WITHOUT ROWID;
--> statement-breakpoint
-- Top row first, with the tie-break the playlist loader used: 'd' and four base62 digits of the
-- row number, a valid `fractional-indexing` integer key for up to 62^4 (14.7 million) rows a playlist.
INSERT INTO `__new_playlist_videos` (`playlistId`, `videoId`, `rank`, `addedAt`, `progress`)
SELECT
	`playlistId`,
	`videoId`,
	'd'
		|| substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', `n` / 238328 % 62 + 1, 1)
		|| substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', `n` / 3844 % 62 + 1, 1)
		|| substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', `n` / 62 % 62 + 1, 1)
		|| substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', `n` % 62 + 1, 1),
	`addedAt`,
	`progress`
FROM (
	SELECT
		`playlistId`,
		`videoId`,
		`addedAt`,
		`progress`,
		ROW_NUMBER() OVER (PARTITION BY `playlistId` ORDER BY `position` DESC, `videoId` ASC) AS `n`
	FROM `playlist_videos`
);
--> statement-breakpoint
DROP TABLE `playlist_videos`;
--> statement-breakpoint
ALTER TABLE `__new_playlist_videos` RENAME TO `playlist_videos`;
--> statement-breakpoint
CREATE INDEX `playlist_videos_rank` ON `playlist_videos` (`playlistId`,`rank`);
--> statement-breakpoint
CREATE TRIGGER `playlist_videos_insert` AFTER INSERT ON `playlist_videos` BEGIN
	UPDATE `playlists`
	SET `videoCount` = `videoCount` + 1, `updatedAt` = CAST(unixepoch('subsec') * 1000 AS INTEGER)
	WHERE `id` = NEW.`playlistId`;
END;
--> statement-breakpoint
CREATE TRIGGER `playlist_videos_delete` AFTER DELETE ON `playlist_videos` BEGIN
	UPDATE `playlists`
	SET `videoCount` = `videoCount` - 1, `updatedAt` = CAST(unixepoch('subsec') * 1000 AS INTEGER)
	WHERE `id` = OLD.`playlistId`;
END;
--> statement-breakpoint
CREATE TRIGGER `liked_videos_insert` AFTER INSERT ON `playlist_videos` BEGIN
	INSERT INTO `video_ratings` (`userId`, `videoId`, `value`, `ratedAt`)
	SELECT `playlists`.`userId`, NEW.`videoId`, 1, NEW.`addedAt`
	FROM `playlists`
	WHERE `playlists`.`id` = NEW.`playlistId` AND `playlists`.`kind` = 'liked'
	ON CONFLICT (`userId`, `videoId`) DO UPDATE SET `value` = 1, `ratedAt` = excluded.`ratedAt`
	WHERE `video_ratings`.`value` <> 1;
END;
--> statement-breakpoint
CREATE TRIGGER `liked_videos_delete` AFTER DELETE ON `playlist_videos` BEGIN
	UPDATE `video_ratings`
	SET `value` = 0, `ratedAt` = CAST(unixepoch('subsec') * 1000 AS INTEGER)
	WHERE `videoId` = OLD.`videoId`
		AND `value` = 1
		AND `userId` = (
			SELECT `playlists`.`userId` FROM `playlists`
			WHERE `playlists`.`id` = OLD.`playlistId` AND `playlists`.`kind` = 'liked'
		);
END;
