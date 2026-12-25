CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`providerAccountId` text NOT NULL,
	`provider` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`accessTokenExpiresAt` integer,
	`refreshTokenExpiresAt` integer,
	`scope` text,
	`password` text,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`type` text,
	`expires_at` integer,
	`token_type` text,
	`session_state` text,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider_providerAccountId_unique` ON `account` (`provider`,`providerAccountId`);--> statement-breakpoint
CREATE TABLE `analytics_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sessionId` text NOT NULL,
	`pageViewId` text NOT NULL,
	`occurredAt` integer NOT NULL,
	`name` text NOT NULL,
	`path` text NOT NULL,
	`label` text,
	`targetUrl` text,
	`metric` text,
	`rating` text,
	`value` real,
	FOREIGN KEY (`sessionId`) REFERENCES `analytics_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pageViewId`) REFERENCES `analytics_page_views`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analytics_events_name_occurredAt_idx` ON `analytics_events` (`name`,`occurredAt`);--> statement-breakpoint
CREATE INDEX `analytics_events_pageViewId_idx` ON `analytics_events` (`pageViewId`);--> statement-breakpoint
CREATE INDEX `analytics_events_sessionId_idx` ON `analytics_events` (`sessionId`);--> statement-breakpoint
CREATE TABLE `analytics_page_views` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionId` text NOT NULL,
	`visitorId` text NOT NULL,
	`occurredAt` integer NOT NULL,
	`sequence` integer NOT NULL,
	`path` text NOT NULL,
	`locale` text NOT NULL,
	`title` text,
	`isNotFound` integer DEFAULT false NOT NULL,
	`engagementMs` integer DEFAULT 0 NOT NULL,
	`maxScrollPercent` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `analytics_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analytics_page_views_occurredAt_idx` ON `analytics_page_views` (`occurredAt`);--> statement-breakpoint
CREATE INDEX `analytics_page_views_path_occurredAt_idx` ON `analytics_page_views` (`path`,`occurredAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `analytics_page_views_sessionId_sequence_key` ON `analytics_page_views` (`sessionId`,`sequence`);--> statement-breakpoint
CREATE TABLE `analytics_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`visitorId` text NOT NULL,
	`startedAt` integer NOT NULL,
	`lastSeenAt` integer NOT NULL,
	`isNewVisitor` integer NOT NULL,
	`isInternal` integer NOT NULL,
	`landingPath` text NOT NULL,
	`referrerHost` text,
	`referrerPath` text,
	`utmSource` text,
	`utmMedium` text,
	`utmCampaign` text,
	`utmTerm` text,
	`utmContent` text,
	`channel` text NOT NULL,
	`deviceType` text NOT NULL,
	`browser` text NOT NULL,
	`os` text NOT NULL,
	`screenWidth` integer,
	`screenHeight` integer,
	`language` text,
	`timezone` text,
	`country` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `analytics_sessions_startedAt_idx` ON `analytics_sessions` (`startedAt`);--> statement-breakpoint
CREATE INDEX `analytics_sessions_visitorId_startedAt_idx` ON `analytics_sessions` (`visitorId`,`startedAt`);--> statement-breakpoint
CREATE TABLE `announcement_reads` (
	`announcementId` text NOT NULL,
	`userId` text NOT NULL,
	`readAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	PRIMARY KEY(`announcementId`, `userId`),
	FOREIGN KEY (`announcementId`) REFERENCES `announcements`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `announcements` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`ctaLabel` text,
	`ctaHref` text,
	`authorId` text,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	FOREIGN KEY (`authorId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `announcements_createdAt_idx` ON `announcements` (`createdAt`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionToken` text NOT NULL,
	`userId` text NOT NULL,
	`expires` integer NOT NULL,
	`ipAddress` text,
	`userAgent` text,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_sessionToken_unique` ON `session` (`sessionToken`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`userId`);--> statement-breakpoint
CREATE TABLE `authenticator` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`credentialPublicKey` text NOT NULL,
	`userId` text NOT NULL,
	`credentialID` text NOT NULL,
	`counter` integer NOT NULL,
	`credentialDeviceType` text NOT NULL,
	`credentialBackedUp` integer NOT NULL,
	`transports` text,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`aaguid` text,
	`providerAccountId` text,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `authenticator_credentialID_unique` ON `authenticator` (`credentialID`);--> statement-breakpoint
CREATE INDEX `authenticator_userId_idx` ON `authenticator` (`userId`);--> statement-breakpoint
CREATE TABLE `external_participants` (
	`id` text PRIMARY KEY NOT NULL,
	`firstName` text,
	`firstNameKo` text,
	`lastName` text,
	`lastNameKo` text,
	`studentId` text,
	`email` text,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`sessionId` text NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `sessions`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `generations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`startDate` text NOT NULL,
	`endDate` text,
	`name` text NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer))
);
--> statement-breakpoint
CREATE TABLE `maintenance_tasks` (
	`name` text PRIMARY KEY NOT NULL,
	`cursor` text,
	`leaseUntil` integer,
	`result` text,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`finishedAt` integer
);
--> statement-breakpoint
CREATE TABLE `mcp_action_request` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`clientId` text,
	`clientName` text,
	`tool` text NOT NULL,
	`input` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`expiresAt` integer NOT NULL,
	`decidedAt` integer,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mcp_action_request_userId_createdAt_idx` ON `mcp_action_request` (`userId`,`createdAt`);--> statement-breakpoint
CREATE TABLE `mcp_audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`userId` text,
	`role` text NOT NULL,
	`clientId` text,
	`clientName` text,
	`tool` text NOT NULL,
	`input` text NOT NULL,
	`outcome` text NOT NULL,
	`errorCode` text,
	`targetId` text,
	`durationMs` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "mcp_audit_log_role_check" CHECK("mcp_audit_log"."role" in ('MEMBER', 'CORE', 'LEAD', 'ALUMNUS', 'UNVERIFIED'))
);
--> statement-breakpoint
CREATE INDEX `mcp_audit_log_userId_createdAt_idx` ON `mcp_audit_log` (`userId`,`createdAt`);--> statement-breakpoint
CREATE TABLE `mcp_image_upload` (
	`id` text PRIMARY KEY NOT NULL,
	`objectKey` text,
	`userId` text,
	`kind` text NOT NULL,
	`sizeBytes` integer,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`expiresAt` integer NOT NULL,
	`completedAt` integer,
	`rejectedAt` integer,
	`claimedAt` integer,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_image_upload_objectKey_unique` ON `mcp_image_upload` (`objectKey`);--> statement-breakpoint
CREATE INDEX `mcp_image_upload_userId_createdAt_idx` ON `mcp_image_upload` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `mcp_image_upload_expiresAt_idx` ON `mcp_image_upload` (`expiresAt`);--> statement-breakpoint
CREATE TABLE `jwks` (
	`id` text PRIMARY KEY NOT NULL,
	`publicKey` text NOT NULL,
	`privateKey` text NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer,
	`alg` text,
	`crv` text
);
--> statement-breakpoint
CREATE TABLE `oauth_access_token` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`clientId` text NOT NULL,
	`sessionId` text,
	`userId` text,
	`referenceId` text,
	`authorizationCodeId` text,
	`resources` text,
	`requestedUserInfoClaims` text,
	`refreshId` text,
	`expiresAt` integer NOT NULL,
	`createdAt` integer NOT NULL,
	`revoked` integer,
	`confirmation` text,
	`scopes` text NOT NULL,
	FOREIGN KEY (`clientId`) REFERENCES `oauth_client`(`clientId`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sessionId`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`refreshId`) REFERENCES `oauth_refresh_token`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_access_token_token_unique` ON `oauth_access_token` (`token`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_clientId_idx` ON `oauth_access_token` (`clientId`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_sessionId_idx` ON `oauth_access_token` (`sessionId`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_userId_idx` ON `oauth_access_token` (`userId`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_authorizationCodeId_idx` ON `oauth_access_token` (`authorizationCodeId`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_refreshId_idx` ON `oauth_access_token` (`refreshId`);--> statement-breakpoint
CREATE TABLE `oauth_client` (
	`id` text PRIMARY KEY NOT NULL,
	`clientId` text NOT NULL,
	`clientSecret` text,
	`clientDiscoveryId` text,
	`disabled` integer DEFAULT false,
	`skipConsent` integer,
	`enableEndSession` integer,
	`subjectType` text,
	`scopes` text,
	`clientCredentialsScopes` text,
	`userId` text,
	`createdAt` integer,
	`updatedAt` integer,
	`name` text,
	`uri` text,
	`icon` text,
	`contacts` text,
	`tos` text,
	`policy` text,
	`softwareId` text,
	`softwareVersion` text,
	`softwareStatement` text,
	`redirectUris` text NOT NULL,
	`postLogoutRedirectUris` text,
	`backchannelLogoutUri` text,
	`backchannelLogoutSessionRequired` integer,
	`tokenEndpointAuthMethod` text,
	`applicationType` text,
	`jwks` text,
	`jwksUri` text,
	`grantTypes` text,
	`responseTypes` text,
	`requirePKCE` integer,
	`dpopBoundAccessTokens` integer DEFAULT false,
	`referenceId` text,
	`metadata` text,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_client_clientId_unique` ON `oauth_client` (`clientId`);--> statement-breakpoint
CREATE INDEX `oauth_client_userId_idx` ON `oauth_client` (`userId`);--> statement-breakpoint
CREATE TABLE `oauth_client_assertion` (
	`id` text PRIMARY KEY NOT NULL,
	`expiresAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_client_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`clientId` text NOT NULL,
	`resourceId` text NOT NULL,
	`metadata` text,
	`createdAt` integer,
	FOREIGN KEY (`clientId`) REFERENCES `oauth_client`(`clientId`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resourceId`) REFERENCES `oauth_resource`(`identifier`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `oauth_client_resource_clientId_idx` ON `oauth_client_resource` (`clientId`);--> statement-breakpoint
CREATE INDEX `oauth_client_resource_resourceId_idx` ON `oauth_client_resource` (`resourceId`);--> statement-breakpoint
CREATE TABLE `oauth_consent` (
	`id` text PRIMARY KEY NOT NULL,
	`clientId` text NOT NULL,
	`userId` text,
	`referenceId` text,
	`resources` text,
	`requestedUserInfoClaims` text,
	`scopes` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`clientId`) REFERENCES `oauth_client`(`clientId`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `oauth_consent_clientId_idx` ON `oauth_consent` (`clientId`);--> statement-breakpoint
CREATE INDEX `oauth_consent_userId_idx` ON `oauth_consent` (`userId`);--> statement-breakpoint
CREATE TABLE `oauth_refresh_token` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`clientId` text NOT NULL,
	`sessionId` text,
	`userId` text NOT NULL,
	`referenceId` text,
	`authorizationCodeId` text,
	`resources` text,
	`requestedUserInfoClaims` text,
	`expiresAt` integer NOT NULL,
	`createdAt` integer NOT NULL,
	`revoked` integer,
	`rotatedAt` integer,
	`rotationReplayResponse` text,
	`rotationReplayExpiresAt` integer,
	`authTime` integer,
	`confirmation` text,
	`scopes` text NOT NULL,
	FOREIGN KEY (`clientId`) REFERENCES `oauth_client`(`clientId`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sessionId`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_refresh_token_token_unique` ON `oauth_refresh_token` (`token`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_clientId_idx` ON `oauth_refresh_token` (`clientId`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_sessionId_idx` ON `oauth_refresh_token` (`sessionId`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_userId_idx` ON `oauth_refresh_token` (`userId`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_authorizationCodeId_idx` ON `oauth_refresh_token` (`authorizationCodeId`);--> statement-breakpoint
CREATE TABLE `oauth_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`name` text NOT NULL,
	`accessTokenTtl` integer,
	`refreshTokenTtl` integer,
	`signingAlgorithm` text,
	`signingKeyId` text,
	`allowedScopes` text,
	`customClaims` text,
	`dpopBoundAccessTokensRequired` integer DEFAULT false,
	`disabled` integer DEFAULT false,
	`createdAt` integer,
	`updatedAt` integer,
	`policyVersion` integer,
	`metadata` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_resource_identifier_unique` ON `oauth_resource` (`identifier`);--> statement-breakpoint
CREATE TABLE `parts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`generationId` integer,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`displayOrder` integer DEFAULT 10 NOT NULL,
	FOREIGN KEY (`generationId`) REFERENCES `generations`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects_to_tags` (
	`project_id` text NOT NULL,
	`tag_id` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`nameKo` text,
	`description` text DEFAULT '' NOT NULL,
	`descriptionKo` text,
	`content` text DEFAULT '' NOT NULL,
	`contentKo` text DEFAULT '' NOT NULL,
	`mainImage` text DEFAULT '/project-default.png' NOT NULL,
	`images` text DEFAULT '[]' NOT NULL,
	`repoUrl` text,
	`demoUrl` text,
	`authorId` text NOT NULL,
	`generationId` integer NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	FOREIGN KEY (`authorId`) REFERENCES `user`(`id`) ON UPDATE cascade ON DELETE no action,
	FOREIGN KEY (`generationId`) REFERENCES `generations`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`nameKo` text NOT NULL,
	`description` text,
	`descriptionKo` text,
	`mainImage` text DEFAULT '/session-default.png' NOT NULL,
	`images` text DEFAULT '[]' NOT NULL,
	`authorId` text NOT NULL,
	`partId` integer,
	`internalOpen` integer DEFAULT false,
	`publicOpen` integer DEFAULT false,
	`maxCapacity` integer DEFAULT 0,
	`location` text,
	`locationKo` text,
	`type` text DEFAULT 'Part Session',
	`category` text DEFAULT 'tech_talk' NOT NULL,
	`displayOnWebsite` integer DEFAULT true,
	`startAt` integer,
	`endAt` integer,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	FOREIGN KEY (`authorId`) REFERENCES `user`(`id`) ON UPDATE cascade ON DELETE no action,
	FOREIGN KEY (`partId`) REFERENCES `parts`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "sessions_type_check" CHECK("sessions"."type" in ('General Session', 'Part Session')),
	CONSTRAINT "sessions_category_check" CHECK("sessions"."category" in ('tech_talk', 'part_session', 'hackathon', 'demo_day', 'devrel'))
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `userToSession` (
	`user_id` text NOT NULL,
	`sessionId` text NOT NULL,
	PRIMARY KEY(`user_id`, `sessionId`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`sessionId`) REFERENCES `sessions`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users_to_parts` (
	`user_id` text NOT NULL,
	`part_id` integer NOT NULL,
	`userType` text DEFAULT 'Primary',
	PRIMARY KEY(`user_id`, `part_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`part_id`) REFERENCES `parts`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "users_to_parts_userType_check" CHECK("users_to_parts"."userType" in ('Core', 'Primary', 'Secondary'))
);
--> statement-breakpoint
CREATE TABLE `users_to_projects` (
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `project_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`emailVerified` integer,
	`betterAuthEmailVerified` integer DEFAULT false NOT NULL,
	`image` text,
	`firstName` text,
	`firstNameKo` text,
	`lastName` text,
	`lastNameKo` text,
	`role` text DEFAULT 'UNVERIFIED' NOT NULL,
	`githubId` text,
	`instagramId` text,
	`linkedinId` text,
	`registeredAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`isForeigner` integer DEFAULT false NOT NULL,
	`major` text,
	`studentId` integer,
	`telephone` text,
	`sessionNotiEmail` integer DEFAULT true NOT NULL,
	CONSTRAINT "user_role_check" CHECK("user"."role" in ('MEMBER', 'CORE', 'LEAD', 'ALUMNUS', 'UNVERIFIED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verificationToken` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`token` text NOT NULL,
	`expires` integer NOT NULL,
	`createdAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updatedAt` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verificationToken_identifier_idx` ON `verificationToken` (`identifier`);