CREATE TABLE "texera_v2"."chat" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."chat_member" (
	"chat_id" uuid NOT NULL,
	"uid" integer NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_member_chat_id_uid_pk" PRIMARY KEY("chat_id","uid")
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."chat_workflow" (
	"chat_id" uuid NOT NULL,
	"wid" integer NOT NULL,
	"is_primary" boolean DEFAULT true NOT NULL,
	CONSTRAINT "chat_workflow_chat_id_wid_pk" PRIMARY KEY("chat_id","wid")
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"client_message_id" uuid,
	"author_kind" text NOT NULL,
	"author_uid" integer,
	"author_name" text,
	"author_handle" text,
	"parts" jsonb NOT NULL,
	"thread_root_id" uuid,
	"anchor_operator_id" text,
	"anchor_label" text,
	"also_to_channel" boolean DEFAULT false NOT NULL,
	"context" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "message_chat_client_id_key" UNIQUE("chat_id","client_message_id")
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."message_reaction" (
	"message_id" uuid NOT NULL,
	"uid" integer NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_reaction_message_id_uid_emoji_pk" PRIMARY KEY("message_id","uid","emoji")
);
--> statement-breakpoint
ALTER TABLE "texera_v2"."chat_member" ADD CONSTRAINT "chat_member_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "texera_v2"."chat_workflow" ADD CONSTRAINT "chat_workflow_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "texera_v2"."message" ADD CONSTRAINT "message_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "texera_v2"."message_reaction" ADD CONSTRAINT "message_reaction_message_id_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "texera_v2"."message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_workflow_wid_idx" ON "texera_v2"."chat_workflow" USING btree ("wid");--> statement-breakpoint
CREATE INDEX "message_chat_created_idx" ON "texera_v2"."message" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "message_thread_root_idx" ON "texera_v2"."message" USING btree ("thread_root_id");