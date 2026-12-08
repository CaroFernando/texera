CREATE TABLE "texera_v2"."follow_up" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"wid" integer NOT NULL,
	"thread_root_id" uuid,
	"message_id" uuid,
	"source_turn_id" uuid,
	"note" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"requested_by_uid" integer NOT NULL,
	"requested_by_name" text NOT NULL,
	"agent_handle" text NOT NULL,
	"agent_name" text NOT NULL,
	"detail" text,
	"turn_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "texera_v2"."follow_up" ADD CONSTRAINT "follow_up_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "follow_up_chat_idx" ON "texera_v2"."follow_up" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "follow_up_status_idx" ON "texera_v2"."follow_up" USING btree ("status");