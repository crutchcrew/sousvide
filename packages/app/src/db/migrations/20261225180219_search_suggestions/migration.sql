PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY,
	`username` text NOT NULL UNIQUE,
	`passwordHash` text NOT NULL,
	`displayName` text,
	`email` text,
	`avatarUrl` text,
	`role` text DEFAULT 'user' NOT NULL,
	`preferences` text DEFAULT '{"autoplay":false,"playbackDiagnostics":false,"quality":"auto","cellularQuality":"auto","minimumQuality":"144p","speed":1,"volume":100,"captions":[],"relatedVideos":true,"watchHistory":true,"savePlayerPosition":true,"seekStep":10,"keyboardShortcuts":true,"showDislikes":true,"sponsorblock":true,"sponsorblockSegmentsOnHover":false,"sponsorblockCategories":{"sponsor":{"segment":false,"button":true},"selfpromo":{"segment":false,"button":false},"interaction":{"segment":false,"button":false},"intro":{"segment":false,"button":true},"outro":{"segment":false,"button":true},"preview":{"segment":false,"button":false},"music_offtopic":{"segment":false,"button":true},"filler":{"segment":false,"button":false},"poi_highlight":{"segment":false,"button":false},"exclusive_access":{"segment":false,"button":true}},"dearrowTitles":true,"dearrowThumbnails":true,"dearrowCasual":false,"colorScheme":"system","defaultHome":"home","onboarded":false,"recommendVods":true,"recommendLive":false,"recommendStations":true,"hideAiChannels":true,"hideWatched":false,"searchSuggestions":true}' NOT NULL,
	`notificationsSeenAt` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`onboarding` text
);
--> statement-breakpoint
INSERT INTO `__new_users`(`id`, `username`, `passwordHash`, `displayName`, `email`, `avatarUrl`, `role`, `preferences`, `notificationsSeenAt`, `createdAt`, `updatedAt`, `onboarding`) SELECT `id`, `username`, `passwordHash`, `displayName`, `email`, `avatarUrl`, `role`, `preferences`, `notificationsSeenAt`, `createdAt`, `updatedAt`, `onboarding` FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);