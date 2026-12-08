CREATE TABLE "texera_v2"."agent_last_seen" (
	"chat_id" uuid NOT NULL,
	"agent_handle" text NOT NULL,
	"last_change_event_id" integer NOT NULL,
	CONSTRAINT "agent_last_seen_chat_id_agent_handle_pk" PRIMARY KEY("chat_id","agent_handle")
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."agent_turn" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"wid" integer NOT NULL,
	"agent_handle" text NOT NULL,
	"trigger_message_id" uuid,
	"reply_message_id" uuid,
	"invoked_by_uid" integer NOT NULL,
	"status" text NOT NULL,
	"model" text NOT NULL,
	"usage" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."chat_summary" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"covers_through_created_at" timestamp with time zone NOT NULL,
	"covers_through_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "texera_v2"."message" ADD COLUMN "agent_meta" jsonb;--> statement-breakpoint
ALTER TABLE "texera_v2"."agent_last_seen" ADD CONSTRAINT "agent_last_seen_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "texera_v2"."agent_turn" ADD CONSTRAINT "agent_turn_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "texera_v2"."chat_summary" ADD CONSTRAINT "chat_summary_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_turn_chat_idx" ON "texera_v2"."agent_turn" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_summary_chat_idx" ON "texera_v2"."chat_summary" USING btree ("chat_id","created_at");