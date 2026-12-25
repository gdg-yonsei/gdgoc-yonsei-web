CREATE TABLE "maintenance_tasks" (
	"name" text PRIMARY KEY NOT NULL,
	"cursor" text,
	"leaseUntil" timestamp,
	"result" jsonb,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"finishedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE "mcp_action_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"userId" text NOT NULL,
	"clientId" text,
	"clientName" text,
	"tool" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"expiresAt" timestamp NOT NULL,
	"decidedAt" timestamp
);
--> statement-breakpoint
ALTER TABLE "mcp_action_request" ADD CONSTRAINT "mcp_action_request_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_action_request_userId_createdAt_idx" ON "mcp_action_request" USING btree ("userId","createdAt");