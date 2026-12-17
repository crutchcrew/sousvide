-- Hand-edited. drizzle-kit rebuilds the table, because SQLite adds no column whose default is an
-- expression, and `indexId` defaults to 63 random bits in 16 uppercase hex digits, as upstream's
-- is a non-negative int64. The default is on the table, so every writer gets an id, the raw-SQL
-- ones included, and the copy below gives each existing row its own: `random()` runs once a row.
-- The unique index proves no two entries of a playlist share one. A rebuild drops what drizzle
-- can't declare, so this writes back `WITHOUT ROWID` and the four triggers of
-- `20261114220247_playlist_rank`, unchanged. The `PRAGMA foreign_keys` lines drizzle-kit adds are
-- gone: migrations run with foreign keys off already.
CREATE TABLE `__new_playlist_videos` (
	`playlistId` text NOT NULL,
	`videoId` text NOT NULL,
	`rank` text NOT NULL,
	`indexId` text DEFAULT (printf('%016X', random() & 0x7FFFFFFFFFFFFFFF)) NOT NULL,
	`addedAt` integer NOT NULL,
	`progress` integer,
	CONSTRAINT `playlist_videos_pk` PRIMARY KEY(`playlistId`, `videoId`),
	CONSTRAINT `fk_playlist_videos_playlistId_playlists_id_fk` FOREIGN KEY (`playlistId`) REFERENCES `playlists`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_playlist_videos_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_playlist_videos` (`playlistId`, `videoId`, `rank`, `addedAt`, `progress`)
SELECT `playlistId`, `videoId`, `rank`, `addedAt`, `progress` FROM `playlist_videos`;
--> statement-breakpoint
DROP TABLE `playlist_videos`;
--> statement-breakpoint
ALTER TABLE `__new_playlist_videos` RENAME TO `playlist_videos`;
--> statement-breakpoint
CREATE INDEX `playlist_videos_rank` ON `playlist_videos` (`playlistId`,`rank`);
--> statement-breakpoint
CREATE UNIQUE INDEX `playlist_videos_index_id` ON `playlist_videos` (`playlistId`,`indexId`);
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
