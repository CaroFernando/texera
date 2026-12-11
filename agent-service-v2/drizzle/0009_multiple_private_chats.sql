ALTER TABLE "texera_v2"."chat" DROP CONSTRAINT "chat_private_key_key";--> statement-breakpoint
ALTER TABLE "texera_v2"."chat" ADD COLUMN "auto_title" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "texera_v2"."chat" SET "auto_title" = true WHERE "visibility" = 'private';
