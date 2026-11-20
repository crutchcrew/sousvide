CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`hash` text NOT NULL UNIQUE,
	`scopes` text NOT NULL,
	`label` text NOT NULL,
	`createdAt` integer NOT NULL,
	`lastUsedAt` integer NOT NULL,
	`expiresAt` integer,
	`revokedAt` integer,
	CONSTRAINT `fk_api_tokens_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY,
	`username` text NOT NULL UNIQUE,
	`passwordHash` text NOT NULL,
	`displayName` text,
	`email` text,
	`avatarUrl` text,
	`role` text DEFAULT 'user' NOT NULL,
	`preferences` text DEFAULT '{"autoplay":false,"playbackDiagnostics":false,"quality":"auto","cellularQuality":"auto","minimumQuality":"144p","speed":1,"volume":100,"captions":[],"relatedVideos":true,"watchHistory":true,"savePlayerPosition":true,"seekStep":10,"sponsorblock":true,"sponsorblockCategories":{"sponsor":"skip","selfpromo":"ask","interaction":"ask","intro":"show","outro":"show","preview":"show","music_offtopic":"show","filler":"off","poi_highlight":"show","exclusive_access":"show"},"colorScheme":"system","style":"flat","defaultHome":"home","onboarded":false,"recommendVods":true,"recommendLive":false,"recommendStations":true}' NOT NULL,
	`notificationsSeenAt` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_users`(`id`, `username`, `passwordHash`, `displayName`, `email`, `avatarUrl`, `role`, `preferences`, `notificationsSeenAt`, `createdAt`, `updatedAt`) SELECT `id`, `username`, `passwordHash`, `displayName`, `email`, `avatarUrl`, `role`, `preferences`, `notificationsSeenAt`, `createdAt`, `updatedAt` FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `api_tokens_user_idx` ON `api_tokens` (`userId`);