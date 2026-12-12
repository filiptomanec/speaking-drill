import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { Grade, MeaningUnit, TypingData, AttemptMetrics } from "@/lib/types";
import type { TranscriptWord } from "@/lib/transcription/types";

// Single-user app: no user_id columns. Access control lives in the proxy + API routes.
// Column keys are snake_case on purpose so rows map 1:1 to the app types.

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const items = pgTable(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mode: text("mode", { enum: ["quick_answer", "translation"] }).notNull(),
    prompt: text("prompt").notNull(), // EN question (quick_answer) or CZ sentence (translation)
    context: text("context").notNull().default(""),
    situation: text("situation").notNull(),
    communicative_function: text("communicative_function").notNull(),
    grammar_target: text("grammar_target").notNull().default(""),
    level: smallint("level").notNull(),
    meaning_units: jsonb("meaning_units").$type<MeaningUnit[]>().notNull().default([]),
    reference_answers: jsonb("reference_answers").$type<string[]>().notNull().default([]),
    target_phrase: text("target_phrase").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    source: text("source").notNull().default("generated"),
    generator_model: text("generator_model"),
    generator_prompt_version: text("generator_prompt_version"),
    active: boolean("active").notNull().default(true),
    created_at: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("items_mode_level_idx").on(t.mode, t.level),
    check("items_level_check", sql`${t.level} between 1 and 5`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mode: text("mode", { enum: ["quick_answer", "translation"] }).notNull(),
    input_mode: text("input_mode", { enum: ["voice", "text"] }).notNull(),
    planned_minutes: smallint("planned_minutes").notNull(),
    kind: text("kind", { enum: ["practice", "checkpoint"] }).notNull().default("practice"),
    started_at: ts("started_at").notNull().defaultNow(),
    ended_at: ts("ended_at"),
    summary: jsonb("summary"),
  },
  (t) => [index("sessions_started_idx").on(t.started_at)],
);

export const checkpoints = pgTable("checkpoints", {
  // Prepared for the monthly checkpoint test (not used in v1 UI).
  id: uuid("id").primaryKey().defaultRandom(),
  item_ids: uuid("item_ids").array().notNull(),
  session_id: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
  created_at: ts("created_at").notNull().defaultNow(),
});

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    session_id: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    item_id: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: ["quick_answer", "translation"] }).notNull(),
    input_mode: text("input_mode", { enum: ["voice", "text"] }).notNull(),
    is_new_item: boolean("is_new_item").notNull(),
    response_text: text("response_text").notNull().default(""),
    // raw timing data (kept so thresholds can change later)
    transcript_words: jsonb("transcript_words").$type<TranscriptWord[] | null>(),
    recording_offset_ms: integer("recording_offset_ms"),
    typing: jsonb("typing").$type<TypingData | null>(),
    // derived metrics
    first_word_latency_ms: integer("first_word_latency_ms"),
    total_time_ms: integer("total_time_ms"),
    speech_duration_ms: integer("speech_duration_ms"),
    words_per_minute: doublePrecision("words_per_minute"),
    ms_per_reference_word: integer("ms_per_reference_word"),
    pause_count: integer("pause_count"),
    long_pause_ms: integer("long_pause_ms"),
    filler_count: integer("filler_count"),
    metrics: jsonb("metrics").$type<AttemptMetrics & { elapsedMs?: number | null; referenceWordCount?: number }>(),
    // grading
    meaning: text("meaning", { enum: ["full", "minor_shift", "partial", "wrong", "no_answer"] }),
    passed: boolean("passed"),
    on_time: boolean("on_time"),
    grade: jsonb("grade").$type<Grade | null>(),
    grader_raw: jsonb("grader_raw"),
    grader_model: text("grader_model"),
    grader_prompt_version: text("grader_prompt_version"),
    grading_error: text("grading_error"),
    // follow-up
    repeat_text: text("repeat_text"),
    repeat_passed: boolean("repeat_passed"),
    repeat_similarity: doublePrecision("repeat_similarity"),
    excluded: boolean("excluded").notNull().default(false),
    excluded_reason: text("excluded_reason"),
    disputed: boolean("disputed").notNull().default(false),
    checkpoint_id: uuid("checkpoint_id").references(() => checkpoints.id, { onDelete: "set null" }),
    created_at: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("attempts_created_idx").on(t.created_at),
    index("attempts_item_idx").on(t.item_id),
    index("attempts_session_idx").on(t.session_id),
  ],
);

/** Queue of items not mastered yet (due_at null = not in the review queue). */
export const itemProgress = pgTable(
  "item_progress",
  {
    item_id: uuid("item_id")
      .primaryKey()
      .references(() => items.id, { onDelete: "cascade" }),
    times_seen: integer("times_seen").notNull().default(0),
    times_passed: integer("times_passed").notNull().default(0),
    consecutive_passes: integer("consecutive_passes").notNull().default(0),
    last_passed: boolean("last_passed"),
    last_seen_at: ts("last_seen_at"),
    due_at: ts("due_at"),
  },
  (t) => [index("item_progress_due_idx").on(t.due_at)],
);

/** Second opinions requested with "Nesouhlasím". */
export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  attempt_id: uuid("attempt_id")
    .notNull()
    .references(() => attempts.id, { onDelete: "cascade" }),
  original_grade: jsonb("original_grade"),
  second_grade: jsonb("second_grade"),
  second_raw: jsonb("second_raw"),
  second_model: text("second_model"),
  second_prompt_version: text("second_prompt_version"),
  original_passed: boolean("original_passed"),
  second_passed: boolean("second_passed"),
  created_at: ts("created_at").notNull().defaultNow(),
});

/** Failed password attempts, for login throttling. */
export const authFailures = pgTable(
  "auth_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip"),
    created_at: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("auth_failures_ip_created_idx").on(t.ip, t.created_at)],
);

/** Paid calls without their own stored row (transcriptions), counted per UTC day for the daily cap. */
export const apiUsage = pgTable(
  "api_usage",
  {
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    n: integer("n").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.kind] })],
);

/**
 * "Na co se zaměřit": what the AI made of a week of answers (topics with rules, a weekly
 * summary), one row per run. Examples in `result` are copied from stored grades, never written
 * by the model. `cost_usd` (from the real token usage) feeds the monthly cap.
 */
export const focusInsights = pgTable(
  "focus_insights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    input_mode: text("input_mode", { enum: ["voice", "text"] }).notNull(),
    status: text("status", { enum: ["pending", "done", "failed"] }).notNull(),
    created_at: ts("created_at").notNull().defaultNow(),
    finished_at: ts("finished_at"),
    window_from: ts("window_from").notNull(),
    window_to: ts("window_to").notNull(),
    /** Graded answers in the window when it ran. */
    answer_count: integer("answer_count").notNull(),
    /** All graded answers of this input mode when it ran (for "20 new since the last one"). */
    total_answers: integer("total_answers").notNull(),
    result: jsonb("result"),
    model: text("model"),
    prompt_version: text("prompt_version"),
    input_tokens: integer("input_tokens"),
    output_tokens: integer("output_tokens"),
    cost_usd: doublePrecision("cost_usd").notNull().default(0),
    error: text("error"),
  },
  (t) => [index("focus_insights_mode_created_idx").on(t.input_mode, t.created_at)],
);
