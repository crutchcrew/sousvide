CREATE TABLE `video_ratings` (
	`userId` text NOT NULL,
	`videoId` text NOT NULL,
	`value` integer NOT NULL,
	`ratedAt` integer NOT NULL,
	CONSTRAINT `video_ratings_pk` PRIMARY KEY(`userId`, `videoId`),
	CONSTRAINT `fk_video_ratings_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_video_ratings_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`),
	CONSTRAINT "video_ratings_value" CHECK("value" IN (-1, 0, 1))
);
--> statement-breakpoint
CREATE INDEX `video_ratings_user_rated` ON `video_ratings` (`userId`,`ratedAt`);
--> statement-breakpoint
INSERT INTO `video_ratings` (`userId`, `videoId`, `value`, `ratedAt`)
SELECT `playlists`.`userId`, `playlist_videos`.`videoId`, 1, `playlist_videos`.`addedAt`
FROM `playlist_videos`
JOIN `playlists` ON `playlists`.`id` = `playlist_videos`.`playlistId`
WHERE `playlists`.`kind` = 'liked';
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
