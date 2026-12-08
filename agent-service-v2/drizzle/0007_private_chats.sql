ALTER TABLE "texera_v2"."chat" ADD COLUMN "visibility" text DEFAULT 'group' NOT NULL;--> statement-breakpoint
ALTER TABLE "texera_v2"."chat" ADD COLUMN "owner_uid" integer;--> statement-breakpoint
ALTER TABLE "texera_v2"."chat" ADD COLUMN "private_key" text;--> statement-breakpoint
ALTER TABLE "texera_v2"."message" ADD COLUMN "shared" jsonb;--> statement-breakpoint
ALTER TABLE "texera_v2"."proposal" ADD COLUMN "origin" jsonb;--> statement-breakpoint
ALTER TABLE "texera_v2"."chat" ADD CONSTRAINT "chat_private_key_key" UNIQUE("private_key");