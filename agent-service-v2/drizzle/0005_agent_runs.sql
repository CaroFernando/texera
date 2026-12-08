CREATE TABLE "texera_v2"."agent_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wid" integer NOT NULL,
	"number" integer NOT NULL,
	"chat_id" uuid NOT NULL,
	"message_id" uuid,
	"thread_root_id" uuid,
	"turn_id" uuid NOT NULL,
	"agent_handle" text NOT NULL,
	"agent_name" text NOT NULL,
	"requested_by_uid" integer NOT NULL,
	"requested_by_name" text NOT NULL,
	"reason" text NOT NULL,
	"cuid" integer NOT NULL,
	"target_operator_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"logical_plan" jsonb NOT NULL,
	"status" text NOT NULL,
	"operators" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"results" jsonb,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decided_by_uid" integer,
	"decided_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "texera_v2"."agent_run" ADD CONSTRAINT "agent_run_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "texera_v2"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_run_wid_idx" ON "texera_v2"."agent_run" USING btree ("wid","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_run_wid_number_uq" ON "texera_v2"."agent_run" USING btree ("wid","number");