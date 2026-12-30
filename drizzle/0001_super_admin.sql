CREATE TABLE `totp_factor` (
	`userId` text PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`recoveryCodes` text DEFAULT '[]' NOT NULL,
	`confirmedAt` integer NOT NULL,
	`lastStep` integer DEFAULT 0 NOT NULL,
	`failedCount` integer DEFAULT 0 NOT NULL,
	`lockedUntil` integer,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `session` ADD `secondFactorAt` integer;--> statement-breakpoint
ALTER TABLE `authenticator` ADD `userVerifiedAt` integer;--> statement-breakpoint
ALTER TABLE `user` ADD `isSuperAdmin` integer DEFAULT false NOT NULL;