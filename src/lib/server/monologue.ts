import "server-only";
import { and, asc, count, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { HttpError } from "@/lib/auth";
import { MAX_RESPONSE_CHARS } from "@/lib/config";
import { getMonologueCoach } from "@/lib/grading/monologue-coach";
import {
  type CoachFeedback,
  type MonologuePrompt,
  type MonologueTopic,
  phraseUsed,
  type RoundHistory,
  type RoundReview,
  stuckPlaces,
  type SubmitTakeResponse,
  TAKE_LIMITS_MS,
  takeMetrics,
  TAKES,
} from "@/lib/monologue";
import { MONOLOGUE_PROMPTS } from "@/lib/monologue-prompts";
import { situationName } from "@/lib/situations";
import type { TranscriptWord } from "@/lib/transcription/types";
import { assertGradeBudget } from "./db";

const { monologueRounds: rounds, monologueTakes: takes } = schema;

/**
 * The prompt for a new round: of the chosen topic, the one used least so far (a random one of
 * those), never the same as the last round. A new topic every round is what carries the gain over.
 */
export async function pickPrompt(topic: MonologueTopic, random = Math.random): Promise<MonologuePrompt> {
  const pool = MONOLOGUE_PROMPTS.filter((p) => topic === "mix" || p.topic === topic);
  const used = await db.select({ id: rounds.prompt_id, n: count() }).from(rounds).groupBy(rounds.prompt_id);
  const uses = new Map(used.map((u) => [u.id, u.n]));
  const [last] = await db.select({ id: rounds.prompt_id }).from(rounds).orderBy(desc(rounds.started_at)).limit(1);
  const candidates = pool.filter((p) => p.id !== last?.id);
  const list = candidates.length ? candidates : pool;
  const least = Math.min(...list.map((p) => uses.get(p.id) ?? 0));
  const fresh = list.filter((p) => (uses.get(p.id) ?? 0) === least);
  return fresh[Math.floor(random() * fresh.length)];
}

export async function startRound(topic: MonologueTopic) {
  const prompt = await pickPrompt(topic);
  const [row] = await db
    .insert(rounds)
    .values({ prompt_id: prompt.id, prompt: prompt.prompt, situation: prompt.situation, topic: prompt.topic })
    .returning({ id: rounds.id });
  return { roundId: row.id, prompt };
}

export type SubmitTakeBody = { take: number; text: string; words: TranscriptWord[] | null; autoStopped?: boolean };

export function validateTakeBody(raw: unknown): SubmitTakeBody {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(b.take) || (b.take as number) < 1 || (b.take as number) > TAKES) throw new HttpError(400, "bad take");
  if (typeof b.text !== "string" || !b.text.trim()) throw new HttpError(400, "Nahrávka je prázdná.");
  if (b.text.length > MAX_RESPONSE_CHARS) throw new HttpError(400, `Odpověď je příliš dlouhá (max. ${MAX_RESPONSE_CHARS} znaků).`);
  if (b.words != null && (!Array.isArray(b.words) || b.words.length > 2000)) throw new HttpError(400, "bad words");
  const words = (b.words as TranscriptWord[] | null) ?? null;
  if (words?.some((w) => typeof w?.word !== "string" || !Number.isFinite(w.start) || !Number.isFinite(w.end))) throw new HttpError(400, "bad words");
  return { take: b.take as number, text: b.text, words, autoStopped: b.autoStopped === true };
}

/** First takes of earlier finished rounds (a new topic each time), oldest first. */
export async function roundHistory(excludeId: string | null, limit = 8): Promise<RoundHistory[]> {
  const rows = await db
    .select({ startedAt: rounds.started_at, wpm: takes.words_per_minute, mid: takes.mid_pauses_per_100 })
    .from(rounds)
    .innerJoin(takes, and(eq(takes.round_id, rounds.id), eq(takes.take, 1)))
    .where(excludeId ? and(isNotNull(rounds.finished_at), ne(rounds.id, excludeId)) : isNotNull(rounds.finished_at))
    .orderBy(desc(rounds.started_at))
    .limit(limit);
  return rows.reverse().map((r) => ({ startedAt: r.startedAt.toISOString(), firstWpm: r.wpm, firstMidPausesPer100: r.mid }));
}

export async function submitTake(roundId: string, body: SubmitTakeBody): Promise<SubmitTakeResponse> {
  const [round] = await db.select().from(rounds).where(eq(rounds.id, roundId)).limit(1);
  if (!round) throw new HttpError(404, "Kolo nenalezeno.");
  const before = await db
    .select({ take: takes.take, text: takes.response_text })
    .from(takes)
    .where(eq(takes.round_id, roundId))
    .orderBy(asc(takes.take));
  const have = new Set(before.map((t) => t.take));
  // In order: take 2 needs take 1. The same take may be sent again (a re-recording replaces it).
  for (let t = 1; t < body.take; t++) if (!have.has(t)) throw new HttpError(409, "Nejdřív předchozí pokus.");

  const metrics = takeMetrics(body.words ?? []);
  const values = {
    round_id: roundId,
    take: body.take,
    limit_ms: TAKE_LIMITS_MS[body.take - 1],
    response_text: body.text,
    transcript_words: body.words,
    auto_stopped: !!body.autoStopped,
    metrics,
    words_per_minute: metrics.wordsPerMinute,
    mid_pauses_per_100: metrics.midPausesPer100,
    mean_run_words: metrics.meanRunWords,
    ai_model: null,
  };
  const [saved] = await db
    .insert(takes)
    .values(values)
    .onConflictDoUpdate({ target: [takes.round_id, takes.take], set: { ...values, created_at: new Date() } })
    .returning({ id: takes.id });

  const res: SubmitTakeResponse = { take: body.take, metrics };

  if (body.take === 1) {
    const out = await runAi(saved.id, () =>
      getMonologueCoach().coach({
        question: round.prompt,
        situation: situationName(round.situation),
        transcript: body.text,
        stuck: stuckPlaces(body.words ?? []),
        limitMs: TAKE_LIMITS_MS[0],
        spokeMs: metrics.speechDurationMs,
      }),
    );
    // A re-recorded first take gets new feedback; the old review (if any) no longer fits.
    await db
      .update(rounds)
      .set({
        feedback: out.ok ? out.result : null,
        review: null,
        finished_at: null,
        ai_model: out.ok ? out.model : round.ai_model,
        ai_prompt_version: out.ok ? out.promptVersion : round.ai_prompt_version,
        ai_error: out.ok ? null : out.error,
      })
      .where(eq(rounds.id, roundId));
    res.feedback = out.ok ? out.result : null;
    res.feedbackError = out.ok ? null : out.error;
    return res;
  }

  const feedback = round.feedback as CoachFeedback | null;
  res.phrasesUsed = feedback ? feedback.phrases.map((p) => phraseUsed(body.text, p.phrase)) : [];
  if (body.take < TAKES) return res;

  let review: RoundReview | null = null;
  let reviewError: string | null = null;
  if (feedback) {
    const first = before.find((t) => t.take === 1)?.text ?? "";
    const out = await runAi(saved.id, () => getMonologueCoach().review({ question: round.prompt, feedback, first, third: body.text }));
    if (out.ok) review = out.result;
    else reviewError = out.error;
  }
  await db
    .update(rounds)
    .set({ review, finished_at: new Date(), ...(reviewError ? { ai_error: reviewError } : {}) })
    .where(eq(rounds.id, roundId));

  const all = await db
    .select({ take: takes.take, metrics: takes.metrics, autoStopped: takes.auto_stopped })
    .from(takes)
    .where(eq(takes.round_id, roundId))
    .orderBy(asc(takes.take));
  res.review = review;
  res.reviewError = reviewError;
  res.takes = all.map((t) => ({ take: t.take, metrics: t.metrics, autoStopped: t.autoStopped }));
  res.history = await roundHistory(roundId);
  return res;
}

/** A paid AI call: counted for the daily cap on the take that started it; a failure never stops the round. */
async function runAi<T>(takeId: string, call: () => Promise<{ result: T; model: string; promptVersion: string }>) {
  try {
    await assertGradeBudget();
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
  }
  try {
    const out = await call();
    await db.update(takes).set({ ai_model: out.model }).where(eq(takes.id, takeId));
    return { ok: true as const, ...out };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error("monologue AI failed", error);
    // A failed call may still have been paid for: it counts too.
    await db.update(takes).set({ ai_model: "failed" }).where(eq(takes.id, takeId));
    return { ok: false as const, error: error.slice(0, 500) };
  }
}
