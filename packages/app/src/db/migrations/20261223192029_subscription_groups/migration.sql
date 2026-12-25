CREATE TABLE `subscription_group_channels` (
	`groupId` text NOT NULL,
	`userId` text NOT NULL,
	`channelId` text NOT NULL,
	CONSTRAINT `subscription_group_channels_pk` PRIMARY KEY(`groupId`, `channelId`),
	CONSTRAINT `subscription_group_channels_group` FOREIGN KEY (`groupId`,`userId`) REFERENCES `subscription_groups`(`id`,`userId`) ON DELETE CASCADE,
	CONSTRAINT `subscription_group_channels_subscription` FOREIGN KEY (`userId`,`channelId`) REFERENCES `subscriptions`(`userId`,`channelId`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `subscription_groups` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`name` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_subscription_groups_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `subscription_groups_userId_name_unique` UNIQUE(`userId`,`name`),
	CONSTRAINT `subscription_groups_id_userId_unique` UNIQUE(`id`,`userId`)
);
--> statement-breakpoint
CREATE INDEX `subscription_group_channels_user` ON `subscription_group_channels` (`userId`,`channelId`);