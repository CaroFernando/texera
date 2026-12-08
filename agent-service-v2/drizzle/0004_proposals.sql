CREATE TABLE "texera_v2"."annotation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wid" integer NOT NULL,
	"operator_id" text NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"author" jsonb NOT NULL,
	"proposal_id" uuid,
	"chat_id" uuid,
	"message_id" uuid,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."operator_lock" (
	"wid" integer NOT NULL,
	"operator_id" text NOT NULL,
	"holder_kind" text NOT NULL,
	"holder_id" text NOT NULL,
	"agent_name" text NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "operator_lock_wid_operator_id_pk" PRIMARY KEY("wid","operator_id")
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wid" integer NOT NULL,
	"number" integer NOT NULL,
	"chat_id" uuid NOT NULL,
	"message_id" uuid,
	"turn_id" uuid NOT NULL,
	"agent_handle" text NOT NULL,
	"agent_name" text NOT NULL,
	"requested_by_uid" integer NOT NULL,
	"requested_by_name" text NOT NULL,
	"title" text NOT NULL,
	"commands" jsonb NOT NULL,
	"base_revisions" jsonb NOT NULL,
	"draft_content" jsonb,
	"revert_commands" jsonb,
	"applied_revisions" jsonb,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decided_by_uid" integer,
	"decided_by_name" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."workflow_agent_settings" (
	"wid" integer PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	"updated_by_uid" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "texera_v2"."proposal" ADD CONSTRAINT "proposal_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "annotation_wid_idx" ON "texera_v2"."annotation" USING btree ("wid","status");--> statement-breakpoint
CREATE INDEX "proposal_wid_idx" ON "texera_v2"."proposal" USING btree ("wid","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_wid_number_uq" ON "texera_v2"."proposal" USING btree ("wid","number");