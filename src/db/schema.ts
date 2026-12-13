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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { ConversationSummary, Evaluation, TurnMetrics } from "@/lib/conversation";
import type { CoachFeedback, RoundReview, TakeMetrics } from "@/lib/monologue";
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

/**
 * "Třikrát rychleji": one longer answer said three times with less time each take. Kept apart
 * from sessions and attempts, so the sentence stats, the review queue and "Na co se zaměřit"
 * stay as they are. The prompt text is copied in, so a reworded prompt keeps its old rounds.
 */
export const monologueRounds = pgTable(
  "monologue_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    prompt_id: text("prompt_id").notNull(),
    prompt: text("prompt").notNull(),
    situation: text("situation").notNull(),
    topic: text("topic", { enum: ["interview", "team"] }).notNull(),
    started_at: ts("started_at").notNull().defaultNow(),
    finished_at: ts("finished_at"),
    /** After take 1: corrections, phrases and his outline. */
    feedback: jsonb("feedback").$type<CoachFeedback | null>(),
    /** After take 3: content kept, phrases used. */
    review: jsonb("review").$type<RoundReview | null>(),
    ai_model: text("ai_model"),
    ai_prompt_version: text("ai_prompt_version"),
    ai_error: text("ai_error"),
  },
  (t) => [index("monologue_rounds_started_idx").on(t.started_at)],
);

export const monologueTakes = pgTable(
  "monologue_takes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    round_id: uuid("round_id")
      .notNull()
      .references(() => monologueRounds.id, { onDelete: "cascade" }),
    take: smallint("take").notNull(),
    limit_ms: integer("limit_ms").notNull(),
    response_text: text("response_text").notNull().default(""),
    transcript_words: jsonb("transcript_words").$type<TranscriptWord[] | null>(),
    auto_stopped: boolean("auto_stopped").notNull().default(false),
    metrics: jsonb("metrics").$type<TakeMetrics>().notNull(),
    words_per_minute: doublePrecision("words_per_minute"),
    mid_pauses_per_100: doublePrecision("mid_pauses_per_100"),
    mean_run_words: doublePrecision("mean_run_words"),
    /** Set when this take started a paid AI call (take 1: coach, take 3: review), for the daily cap. */
    ai_model: text("ai_model"),
    created_at: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("monologue_takes_round_take_idx").on(t.round_id, t.take),
    index("monologue_takes_created_idx").on(t.created_at),
    check("monologue_takes_take_check", sql`${t.take} between 1 and 3`),
  ],
);

/**
 * "Rozhovor": a spoken conversation with an AI interviewer or colleague (follow-up questions,
 * feedback only at the end). Kept apart from the sentence tables like the monologue rounds.
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scenario_id: text("scenario_id").notNull(),
    topic: text("topic", { enum: ["interview", "team"] }).notNull(),
    situation: text("situation").notNull(),
    title: text("title").notNull(),
    started_at: ts("started_at").notNull().defaultNow(),
    finished_at: ts("finished_at"),
    summary: jsonb("summary").$type<ConversationSummary | null>(),
    evaluation: jsonb("evaluation").$type<Evaluation | null>(),
    ai_model: text("ai_model"),
    ai_prompt_version: text("ai_prompt_version"),
    ai_error: text("ai_error"),
    /** Set when the evaluation ran (a paid call), for the daily cap. */
    evaluated_at: ts("evaluated_at"),
  },
  (t) => [index("conversations_started_idx").on(t.started_at)],
);

/** One question and his answer. A row is created with the question; the answer fills it in. */
export const conversationTurns = pgTable(
  "conversation_turns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversation_id: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    n: smallint("n").notNull(),
    question: text("question").notNull(),
    answer_text: text("answer_text"),
    transcript_words: jsonb("transcript_words").$type<TranscriptWord[] | null>(),
    recording_offset_ms: integer("recording_offset_ms"),
    metrics: jsonb("metrics").$type<TurnMetrics | null>(),
    reaction_ms: integer("reaction_ms"),
    words_per_minute: doublePrecision("words_per_minute"),
    answered_at: ts("answered_at"),
    /** Set when this answer started a paid AI call (the next question), for the daily cap. */
    ai_model: text("ai_model"),
    created_at: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("conversation_turns_conv_n_idx").on(t.conversation_id, t.n),
    index("conversation_turns_answered_idx").on(t.answered_at),
  ],
);
