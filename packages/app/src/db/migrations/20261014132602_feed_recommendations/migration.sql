CREATE TABLE `feed_recommendation_pools` (
	`userId` text PRIMARY KEY,
	`signature` text NOT NULL,
	`builtAt` integer NOT NULL,
	CONSTRAINT `fk_feed_recommendation_pools_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `feed_recommendations` (
	`userId` text NOT NULL,
	`videoId` text NOT NULL,
	`score` real NOT NULL,
	CONSTRAINT `feed_recommendations_pk` PRIMARY KEY(`userId`, `videoId`),
	CONSTRAINT `fk_feed_recommendations_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_feed_recommendations_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`) ON DELETE CASCADE
);
