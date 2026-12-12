CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"input_mode" text NOT NULL,
	"is_new_item" boolean NOT NULL,
	"response_text" text DEFAULT '' NOT NULL,
	"transcript_words" jsonb,
	"recording_offset_ms" integer,
	"typing" jsonb,
	"first_word_latency_ms" integer,
	"total_time_ms" integer,
	"speech_duration_ms" integer,
	"words_per_minute" double precision,
	"ms_per_reference_word" integer,
	"pause_count" integer,
	"long_pause_ms" integer,
	"filler_count" integer,
	"metrics" jsonb,
	"meaning" text,
	"passed" boolean,
	"on_time" boolean,
	"grade" jsonb,
	"grader_raw" jsonb,
	"grader_model" text,
	"grader_prompt_version" text,
	"grading_error" text,
	"repeat_text" text,
	"repeat_passed" boolean,
	"repeat_similarity" double precision,
	"excluded" boolean DEFAULT false NOT NULL,
	"excluded_reason" text,
	"disputed" boolean DEFAULT false NOT NULL,
	"checkpoint_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_ids" uuid[] NOT NULL,
	"session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"original_grade" jsonb,
	"second_grade" jsonb,
	"second_raw" jsonb,
	"second_model" text,
	"second_prompt_version" text,
	"original_passed" boolean,
	"second_passed" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_progress" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"times_seen" integer DEFAULT 0 NOT NULL,
	"times_passed" integer DEFAULT 0 NOT NULL,
	"consecutive_passes" integer DEFAULT 0 NOT NULL,
	"last_passed" boolean,
	"last_seen_at" timestamp with time zone,
	"due_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text NOT NULL,
	"prompt" text NOT NULL,
	"context" text DEFAULT '' NOT NULL,
	"situation" text NOT NULL,
	"communicative_function" text NOT NULL,
	"grammar_target" text DEFAULT '' NOT NULL,
	"level" smallint NOT NULL,
	"meaning_units" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reference_answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_phrase" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"source" text DEFAULT 'generated' NOT NULL,
	"generator_model" text,
	"generator_prompt_version" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "items_level_check" CHECK ("items"."level" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text NOT NULL,
	"input_mode" text NOT NULL,
	"planned_minutes" smallint NOT NULL,
	"kind" text DEFAULT 'practice' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"summary" jsonb
);
--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_checkpoint_id_checkpoints_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "public"."checkpoints"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_progress" ADD CONSTRAINT "item_progress_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_created_idx" ON "attempts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "attempts_item_idx" ON "attempts" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "attempts_session_idx" ON "attempts" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "item_progress_due_idx" ON "item_progress" USING btree ("due_at");--> statement-breakpoint
CREATE INDEX "items_mode_level_idx" ON "items" USING btree ("mode","level");--> statement-breakpoint
CREATE INDEX "sessions_started_idx" ON "sessions" USING btree ("started_at");