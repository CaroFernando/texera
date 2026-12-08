CREATE SCHEMA IF NOT EXISTS "texera_v2";
--> statement-breakpoint
CREATE TABLE "texera_v2"."agent_profile" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"handle" text NOT NULL,
	"display_name" text NOT NULL,
	"scope" text NOT NULL,
	"owner_uid" integer,
	"wid" integer,
	"model" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"tool_policy" jsonb NOT NULL,
	"autonomy_override" jsonb,
	"temperature" real,
	"max_steps_per_turn" integer DEFAULT 25 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_profile_scope_owner_wid_handle_key" UNIQUE NULLS NOT DISTINCT("scope","owner_uid","wid","handle"),
	CONSTRAINT "agent_profile_scope_check" CHECK ("texera_v2"."agent_profile"."scope" in ('global', 'user', 'workflow'))
);
