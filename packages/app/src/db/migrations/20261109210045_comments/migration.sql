CREATE TABLE `comment_list_items` (
	`videoId` text NOT NULL,
	`list` text NOT NULL,
	`position` integer NOT NULL,
	`commentId` text NOT NULL,
	CONSTRAINT `comment_list_items_pk` PRIMARY KEY(`videoId`, `list`, `position`),
	CONSTRAINT `fk_comment_list_items_commentId_comments_id_fk` FOREIGN KEY (`commentId`) REFERENCES `comments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comment_list_items_videoId_list_comment_lists_videoId_list_fk` FOREIGN KEY (`videoId`,`list`) REFERENCES `comment_lists`(`videoId`,`list`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `comment_lists` (
	`videoId` text NOT NULL,
	`list` text NOT NULL,
	`commentCount` integer,
	`disabled` integer DEFAULT false NOT NULL,
	`continuation` text,
	`size` integer NOT NULL,
	`fetchedAt` integer NOT NULL,
	CONSTRAINT `comment_lists_pk` PRIMARY KEY(`videoId`, `list`),
	CONSTRAINT `fk_comment_lists_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY,
	`videoId` text NOT NULL,
	`authorId` text NOT NULL,
	`authorHandle` text,
	`authorName` text NOT NULL,
	`authorImage` text,
	`verified` integer NOT NULL,
	`authorIsChannelOwner` integer NOT NULL,
	`sponsorIconUrl` text,
	`likeCount` text NOT NULL,
	`creatorHeart` text,
	`hearted` integer NOT NULL,
	`isPinned` integer NOT NULL,
	`content` text NOT NULL,
	`runs` text NOT NULL,
	`publishedText` text NOT NULL,
	`publishedAt` integer,
	`replyCount` text,
	`repliesToken` text,
	`fetchedAt` integer NOT NULL,
	CONSTRAINT `fk_comments_videoId_videos_id_fk` FOREIGN KEY (`videoId`) REFERENCES `videos`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `comment_list_items_comment_id` ON `comment_list_items` (`commentId`);--> statement-breakpoint
CREATE INDEX `comment_lists_fetched_at` ON `comment_lists` (`fetchedAt`);--> statement-breakpoint
CREATE INDEX `comments_video_id` ON `comments` (`videoId`);
