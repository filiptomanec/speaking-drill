import "server-only";
import { and, asc, count, eq, gte, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { HttpError } from "@/lib/auth";
import { DAILY_GRADE_LIMIT, DAILY_TRANSCRIBE_LIMIT, DAILY_TTS_LIMIT } from "@/lib/config";
import type { Item } from "@/lib/types";

const { items, attempts, disputes, itemProgress, apiUsage, monologueTakes, conversations, conversationTurns } = schema;

/** Columns the app needs from an item (matches the `Item` type). */
export const itemColumns = {
  id: items.id,
  mode: items.mode,
  prompt: items.prompt,
  context: items.context,
  situation: items.situation,
  communicative_function: items.communicative_function,
  grammar_target: items.grammar_target,
  level: items.level,
  meaning_units: items.meaning_units,
  reference_answers: items.reference_answers,
  target_phrase: items.target_phrase,
  tags: items.tags,
};

export async function loadItem(itemId: string): Promise<Item> {
  const [row] = await db.select(itemColumns).from(items).where(eq(items.id, itemId)).limit(1);
  if (!row) throw new HttpError(404, "item not found");
  return row;
}

function startOfTodayUtc() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Throws 429 when the daily grading cap is reached. */
export async function assertGradeBudget() {
  const since = startOfTodayUtc();
  const [[a], [d], [m], [ct], [ce]] = await Promise.all([
    db
      .select({ n: count() })
      .from(attempts)
      .where(and(isNotNull(attempts.grader_model), gte(attempts.created_at, since))),
    db.select({ n: count() }).from(disputes).where(gte(disputes.created_at, since)),
    db
      .select({ n: count() })
      .from(monologueTakes)
      .where(and(isNotNull(monologueTakes.ai_model), gte(monologueTakes.created_at, since))),
    db
      .select({ n: count() })
      .from(conversationTurns)
      .where(and(isNotNull(conversationTurns.ai_model), gte(conversationTurns.answered_at, since))),
    db.select({ n: count() }).from(conversations).where(gte(conversations.evaluated_at, since)),
  ]);
  const used = a.n + d.n + m.n + ct.n + ce.n;
  if (used >= DAILY_GRADE_LIMIT) {
    throw new HttpError(429, `Denní limit hodnocení (${DAILY_GRADE_LIMIT}) je vyčerpaný.`);
  }
  return used;
}

/**
 * Counts one transcription for today (UTC) and throws 429 once the daily cap is passed.
 * The increment is a single upsert, so parallel requests cannot slip past the cap.
 */
export async function consumeTranscribeBudget() {
  const day = startOfTodayUtc().toISOString().slice(0, 10);
  const [row] = await db
    .insert(apiUsage)
    .values({ day, kind: "transcribe", n: 1 })
    .onConflictDoUpdate({ target: [apiUsage.day, apiUsage.kind], set: { n: sql`${apiUsage.n} + 1` } })
    .returning({ n: apiUsage.n });
  if (row.n > DAILY_TRANSCRIBE_LIMIT) {
    throw new HttpError(429, `Denní limit přepisů nahrávek (${DAILY_TRANSCRIBE_LIMIT}) je vyčerpaný.`);
  }
  return row.n;
}

/** Same cap for sentences read aloud (Deepgram text-to-speech). */
export async function consumeSpeechBudget() {
  const day = startOfTodayUtc().toISOString().slice(0, 10);
  const [row] = await db
    .insert(apiUsage)
    .values({ day, kind: "tts", n: 1 })
    .onConflictDoUpdate({ target: [apiUsage.day, apiUsage.kind], set: { n: sql`${apiUsage.n} + 1` } })
    .returning({ n: apiUsage.n });
  if (row.n > DAILY_TTS_LIMIT) {
    throw new HttpError(429, `Denní limit předčítání (${DAILY_TTS_LIMIT}) je vyčerpaný.`);
  }
  return row.n;
}

/** Rebuilds the review-queue row of one item from its non-excluded, graded attempts. */
export async function recomputeProgress(itemId: string) {
  const rows = await db
    .select({ passed: attempts.passed, on_time: attempts.on_time, created_at: attempts.created_at })
    .from(attempts)
    .where(and(eq(attempts.item_id, itemId), eq(attempts.excluded, false), isNotNull(attempts.passed)))
    .orderBy(asc(attempts.created_at));
  if (!rows.length) {
    await db.delete(itemProgress).where(eq(itemProgress.item_id, itemId));
    return;
  }
  let consecutive = 0;
  let timesPassed = 0;
  for (const r of rows) {
    const ok = r.passed === true && r.on_time !== false;
    if (r.passed) timesPassed++;
    consecutive = ok ? consecutive + 1 : 0;
  }
  const last = rows[rows.length - 1];
  const values = {
    times_seen: rows.length,
    times_passed: timesPassed,
    consecutive_passes: consecutive,
    last_passed: last.passed,
    last_seen_at: last.created_at,
    // Not mastered → comes back in the next sessions.
    due_at: consecutive >= 1 ? null : new Date(),
  };
  await db
    .insert(itemProgress)
    .values({ item_id: itemId, ...values })
    .onConflictDoUpdate({ target: itemProgress.item_id, set: values });
}
