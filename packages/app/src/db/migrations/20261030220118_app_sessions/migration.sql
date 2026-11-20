ALTER TABLE `sessions` ADD `client` text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `deviceName` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `appVersion` text;--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`userId`);
