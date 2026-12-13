import "server-only";
import { and, asc, count, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { HttpError } from "@/lib/auth";
import { MAX_RESPONSE_CHARS } from "@/lib/config";
import {
  type ConversationSummary,
  type ConversationTopic,
  type Evaluation,
  type FinishResponse,
  MAX_TURNS,
  type PublicScenario,
  type Scenario,
  type StartConversationResponse,
  type SubmitTurnResponse,
  summarize,
  type TurnMetrics,
  turnMetrics,
} from "@/lib/conversation";
import { SCENARIOS, scenarioById } from "@/lib/conversation-scenarios";
import { type Exchange, getConversationAi } from "@/lib/grading/conversation-ai";
import type { TranscriptWord } from "@/lib/transcription/types";
import { assertGradeBudget } from "./db";

const { conversations, conversationTurns: turns } = schema;

export function publicScenario(s: Scenario): PublicScenario {
  return { id: s.id, topic: s.topic, situation: s.situation, title_cs: s.title_cs, context_cs: s.context_cs };
}

/** Of the chosen topic, the scenario used least so far (a random one of those), never the last one. */
export async function pickScenario(topic: ConversationTopic, random = Math.random): Promise<Scenario> {
  const pool = SCENARIOS.filter((s) => topic === "mix" || s.topic === topic);
  const used = await db.select({ id: conversations.scenario_id, n: count() }).from(conversations).groupBy(conversations.scenario_id);
  const uses = new Map(used.map((u) => [u.id, u.n]));
  const [last] = await db.select({ id: conversations.scenario_id }).from(conversations).orderBy(desc(conversations.started_at)).limit(1);
  const candidates = pool.filter((s) => s.id !== last?.id);
  const list = candidates.length ? candidates : pool;
  const least = Math.min(...list.map((s) => uses.get(s.id) ?? 0));
  const fresh = list.filter((s) => (uses.get(s.id) ?? 0) === least);
  return fresh[Math.floor(random() * fresh.length)];
}

/** A new conversation with its fixed first question (no AI call yet). */
export async function startConversation(topic: ConversationTopic): Promise<StartConversationResponse> {
  const scenario = await pickScenario(topic);
  const [row] = await db
    .insert(conversations)
    .values({ scenario_id: scenario.id, topic: scenario.topic, situation: scenario.situation, title: scenario.title_cs })
    .returning({ id: conversations.id });
  await db.insert(turns).values({ conversation_id: row.id, n: 1, question: scenario.opening });
  return { conversationId: row.id, scenario: publicScenario(scenario), question: scenario.opening, turn: 1 };
}

export type SubmitTurnBody = { turn: number; text: string; words: TranscriptWord[] | null; recordingOffsetMs: number | null };

export function validateTurnBody(raw: unknown): SubmitTurnBody {
  const b = (raw ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(b.turn) || (b.turn as number) < 1 || (b.turn as number) > MAX_TURNS) throw new HttpError(400, "bad turn");
  if (typeof b.text !== "string" || !b.text.trim()) throw new HttpError(400, "Nahrávka je prázdná.");
  if (b.text.length > MAX_RESPONSE_CHARS) throw new HttpError(400, `Odpověď je příliš dlouhá (max. ${MAX_RESPONSE_CHARS} znaků).`);
  if (b.words != null && (!Array.isArray(b.words) || b.words.length > 2000)) throw new HttpError(400, "bad words");
  const words = (b.words as TranscriptWord[] | null) ?? null;
  if (words?.some((w) => typeof w?.word !== "string" || !Number.isFinite(w.start) || !Number.isFinite(w.end))) throw new HttpError(400, "bad words");
  const off = b.recordingOffsetMs;
  const recordingOffsetMs = typeof off === "number" && Number.isFinite(off) && Math.abs(off) < 600_000 ? Math.round(off) : null;
  return { turn: b.turn as number, text: b.text, words, recordingOffsetMs };
}

async function loadOpen(conversationId: string) {
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
  if (!conv) throw new HttpError(404, "Rozhovor nenalezen.");
  const scenario = scenarioById(conv.scenario_id);
  if (!scenario) throw new HttpError(404, "Rozhovor nenalezen.");
  return { conv, scenario };
}

function exchangesOf(rows: { question: string; answer_text: string | null }[]): Exchange[] {
  return rows.filter((r) => r.answer_text != null).map((r) => ({ question: r.question, answer: r.answer_text! }));
}

/**
 * Stores his answer to the current question and gets the next one. Only the latest question can
 * be answered; sending it again (after a failed AI call) replaces the answer and asks again.
 * If the AI fails the answer stays saved and the error goes to the client, which can resend.
 */
export async function submitTurn(conversationId: string, body: SubmitTurnBody): Promise<SubmitTurnResponse> {
  const { conv, scenario } = await loadOpen(conversationId);
  if (conv.finished_at) throw new HttpError(409, "Rozhovor už skončil.");
  const rows = await db.select().from(turns).where(eq(turns.conversation_id, conversationId)).orderBy(asc(turns.n));
  const latest = rows[rows.length - 1];
  if (!latest || latest.n !== body.turn) throw new HttpError(409, "Tahle otázka už není aktuální.");

  const metrics = turnMetrics(body.words ?? [], body.recordingOffsetMs);
  await db
    .update(turns)
    .set({
      answer_text: body.text,
      transcript_words: body.words,
      recording_offset_ms: body.recordingOffsetMs,
      metrics,
      reaction_ms: metrics.reactionMs,
      words_per_minute: metrics.wordsPerMinute,
      answered_at: new Date(),
      ai_model: null,
    })
    .where(eq(turns.id, latest.id));

  const exchanges = exchangesOf(rows.map((r) => (r.id === latest.id ? { ...r, answer_text: body.text } : r)));

  try {
    await assertGradeBudget();
  } catch (err) {
    throw new HttpError(429, err instanceof Error ? err.message : String(err));
  }
  let reply;
  try {
    reply = await getConversationAi().reply({ scenario, exchanges });
    await db.update(turns).set({ ai_model: reply.model }).where(eq(turns.id, latest.id));
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error("conversation AI failed", error);
    // A failed call may still have been paid for: it counts too.
    await db.update(turns).set({ ai_model: "failed" }).where(eq(turns.id, latest.id));
    throw new HttpError(502, "Další otázku se nepodařilo připravit. Zkus to znovu.");
  }

  const { message, done } = reply.result;
  if (!done) {
    await db
      .insert(turns)
      .values({ conversation_id: conversationId, n: body.turn + 1, question: message })
      .onConflictDoUpdate({ target: [turns.conversation_id, turns.n], set: { question: message } });
  }
  return { turn: body.turn, metrics, message, done };
}

/** Earlier finished conversations, oldest first. */
export async function conversationHistory(excludeId: string | null, limit = 8): Promise<FinishResponse["history"]> {
  const rows = await db
    .select({ startedAt: conversations.started_at, summary: conversations.summary })
    .from(conversations)
    .where(excludeId ? and(isNotNull(conversations.finished_at), ne(conversations.id, excludeId)) : isNotNull(conversations.finished_at))
    .orderBy(desc(conversations.started_at))
    .limit(limit);
  return rows
    .filter((r): r is { startedAt: Date; summary: ConversationSummary } => r.summary != null && r.summary.turns > 0)
    .reverse()
    .map((r) => ({ startedAt: r.startedAt.toISOString(), ...r.summary }));
}

/**
 * Ends the conversation (also early, from the X button) and evaluates the answers. A finished
 * conversation returns what it has; the evaluation is retried only if it failed before.
 */
export async function finishConversation(conversationId: string): Promise<FinishResponse> {
  const { conv, scenario } = await loadOpen(conversationId);
  const rows = await db.select().from(turns).where(eq(turns.conversation_id, conversationId)).orderBy(asc(turns.n));
  const answered = rows.filter((r) => r.answer_text != null);
  const summary = summarize(answered.map((r) => r.metrics).filter((m): m is TurnMetrics => m != null));

  let evaluation = conv.evaluation as Evaluation | null;
  let evaluationError: string | null = null;
  const update: Partial<typeof conversations.$inferInsert> = { summary, finished_at: conv.finished_at ?? new Date() };

  if (!evaluation && answered.length > 0) {
    try {
      await assertGradeBudget();
      try {
        const out = await getConversationAi().evaluate({ scenario, exchanges: exchangesOf(answered) });
        evaluation = out.result;
        Object.assign(update, { evaluation, ai_model: out.model, ai_prompt_version: out.promptVersion, ai_error: null, evaluated_at: new Date() });
      } catch (err) {
        evaluationError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        console.error("conversation evaluation failed", evaluationError);
        // A failed call may still have been paid for: it counts too.
        Object.assign(update, { ai_error: evaluationError, evaluated_at: new Date() });
      }
    } catch (err) {
      evaluationError = err instanceof Error ? err.message : String(err);
      update.ai_error = evaluationError;
    }
  }
  await db.update(conversations).set(update).where(eq(conversations.id, conversationId));

  return {
    evaluation,
    evaluationError,
    summary,
    history: await conversationHistory(conversationId),
    turns: answered.map((r) => ({ n: r.n, question: r.question, answer: r.answer_text!, metrics: r.metrics })),
    goals: scenario.goals_cs,
  };
}
