CREATE TABLE "conversation_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"n" smallint NOT NULL,
	"question" text NOT NULL,
	"answer_text" text,
	"transcript_words" jsonb,
	"recording_offset_ms" integer,
	"metrics" jsonb,
	"reaction_ms" integer,
	"words_per_minute" double precision,
	"answered_at" timestamp with time zone,
	"ai_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scenario_id" text NOT NULL,
	"topic" text NOT NULL,
	"situation" text NOT NULL,
	"title" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"summary" jsonb,
	"evaluation" jsonb,
	"ai_model" text,
	"ai_prompt_version" text,
	"ai_error" text,
	"evaluated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "conversation_turns" ADD CONSTRAINT "conversation_turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_turns_conv_n_idx" ON "conversation_turns" USING btree ("conversation_id","n");--> statement-breakpoint
CREATE INDEX "conversation_turns_answered_idx" ON "conversation_turns" USING btree ("answered_at");--> statement-breakpoint
CREATE INDEX "conversations_started_idx" ON "conversations" USING btree ("started_at");