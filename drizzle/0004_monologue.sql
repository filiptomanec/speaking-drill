CREATE TABLE "monologue_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" text NOT NULL,
	"prompt" text NOT NULL,
	"situation" text NOT NULL,
	"topic" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"feedback" jsonb,
	"review" jsonb,
	"ai_model" text,
	"ai_prompt_version" text,
	"ai_error" text
);
--> statement-breakpoint
CREATE TABLE "monologue_takes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"round_id" uuid NOT NULL,
	"take" smallint NOT NULL,
	"limit_ms" integer NOT NULL,
	"response_text" text DEFAULT '' NOT NULL,
	"transcript_words" jsonb,
	"auto_stopped" boolean DEFAULT false NOT NULL,
	"metrics" jsonb NOT NULL,
	"words_per_minute" double precision,
	"mid_pauses_per_100" double precision,
	"mean_run_words" double precision,
	"ai_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monologue_takes_take_check" CHECK ("monologue_takes"."take" between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "monologue_takes" ADD CONSTRAINT "monologue_takes_round_id_monologue_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."monologue_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monologue_rounds_started_idx" ON "monologue_rounds" USING btree ("started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "monologue_takes_round_take_idx" ON "monologue_takes" USING btree ("round_id","take");--> statement-breakpoint
CREATE INDEX "monologue_takes_created_idx" ON "monologue_takes" USING btree ("created_at");