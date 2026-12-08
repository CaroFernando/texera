CREATE TABLE "texera_v2"."change_event" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"wid" integer NOT NULL,
	"author_kind" text NOT NULL,
	"author_uid" integer,
	"author_name" text,
	"op" text NOT NULL,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"rationale" text,
	"violated_lock" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "texera_v2"."workflow_doc" (
	"wid" integer PRIMARY KEY NOT NULL,
	"ystate" "bytea" NOT NULL,
	"content_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "change_event_wid_id_idx" ON "texera_v2"."change_event" USING btree ("wid","id");