import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import type { Mode } from "@/lib/config";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import type { StatAttempt } from "@/lib/stats";

/** Pages are already behind the proxy; this re-checks before reading data. */
async function requirePageOwner() {
  const store = await cookies();
  await io(); // token expiry reads the clock
  if (!(await verifySessionToken(store.get(SESSION_COOKIE)?.value))) redirect("/login");
}

/** Call only after a loader below has run in the same render (it calls `io()`). */
export function daysAgo(days: number) {
  return new Date(Date.now() - days * 86400000);
}

/** "Na co se zaměřit" for the stats page; a new AI run (if due) starts after the response. */
export async function loadFocus(inputMode: "voice" | "text", fixedNow?: Date) {
  await requirePageOwner(); // reads the clock only after this (io())
  const now = fixedNow ?? new Date();
  const { loadFocusView } = await import("./focus");
  return { ...(await loadFocusView(inputMode, now)), now };
}

/** Attempts from the last `weeks` weeks. */
export async function loadStatAttempts(weeks = 9): Promise<StatAttempt[]> {
  await requirePageOwner();
  const a = schema.attempts;
  const rows = await db
    .select({
      created_at: a.created_at,
      mode: a.mode,
      input_mode: a.input_mode,
      is_new_item: a.is_new_item,
      passed: a.passed,
      on_time: a.on_time,
      excluded: a.excluded,
      first_word_latency_ms: a.first_word_latency_ms,
      words_per_minute: a.words_per_minute,
      ms_per_reference_word: a.ms_per_reference_word,
      total_time_ms: a.total_time_ms,
      grade: a.grade,
    })
    .from(a)
    .where(gte(a.created_at, daysAgo(weeks * 7)))
    .orderBy(asc(a.created_at))
    .limit(5000);
  return rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() }));
}

export async function loadHomeData() {
  await requirePageOwner();
  const { itemProgress, items, sessions } = schema;
  const [due, [last], [{ n: itemCount }]] = await Promise.all([
    db
      .select({ mode: items.mode, n: count() })
      .from(itemProgress)
      .innerJoin(items, eq(items.id, itemProgress.item_id))
      .where(isNotNull(itemProgress.due_at))
      .groupBy(items.mode),
    db
      .select({ started_at: sessions.started_at, mode: sessions.mode, summary: sessions.summary })
      .from(sessions)
      .where(isNotNull(sessions.ended_at))
      .orderBy(desc(sessions.started_at))
      .limit(1),
    db.select({ n: count() }).from(items).where(and(eq(items.active, true))),
  ]);
  const dueByMode: Partial<Record<Mode, number>> = {};
  for (const r of due) dueByMode[r.mode] = r.n;
  return { dueByMode, lastSession: last ?? null, itemCount };
}

export type MonologueRow = {
  startedAt: string;
  prompt: string;
  situation: string;
  firstWpm: number | null;
  lastWpm: number | null;
  firstMid: number | null;
  lastMid: number | null;
};

/** Finished "Třikrát rychleji" rounds, newest first: first and last take of each. */
export async function loadMonologueRounds(limit = 8): Promise<MonologueRow[]> {
  await requirePageOwner();
  const r = schema.monologueRounds;
  const t = schema.monologueTakes;
  const rounds = await db
    .select({ id: r.id, started_at: r.started_at, prompt: r.prompt, situation: r.situation })
    .from(r)
    .where(isNotNull(r.finished_at))
    .orderBy(desc(r.started_at))
    .limit(limit);
  if (!rounds.length) return [];
  const takes = await db
    .select({ round_id: t.round_id, take: t.take, wpm: t.words_per_minute, mid: t.mid_pauses_per_100 })
    .from(t)
    .where(inArray(t.round_id, rounds.map((x) => x.id)));
  return rounds.map((x) => {
    const mine = takes.filter((k) => k.round_id === x.id).sort((a, b) => a.take - b.take);
    const first = mine[0];
    const last = mine[mine.length - 1];
    return {
      startedAt: x.started_at.toISOString(),
      prompt: x.prompt,
      situation: x.situation,
      firstWpm: first?.wpm ?? null,
      lastWpm: last?.wpm ?? null,
      firstMid: first?.mid ?? null,
      lastMid: last?.mid ?? null,
    };
  });
}

export type ConversationRow = {
  startedAt: string;
  title: string;
  turns: number;
  medianReactionMs: number | null;
  medianWpm: number | null;
  goalsCovered: number | null;
  goals: number | null;
};

/** The last finished "Rozhovor" conversations, newest first. */
export async function loadConversations(limit = 8): Promise<ConversationRow[]> {
  await requirePageOwner();
  const c = schema.conversations;
  const rows = await db
    .select({ started_at: c.started_at, title: c.title, summary: c.summary, evaluation: c.evaluation })
    .from(c)
    .where(isNotNull(c.finished_at))
    .orderBy(desc(c.started_at))
    .limit(limit);
  return rows
    .filter((r) => (r.summary?.turns ?? 0) > 0)
    .map((r) => ({
      startedAt: r.started_at.toISOString(),
      title: r.title,
      turns: r.summary!.turns,
      medianReactionMs: r.summary!.medianReactionMs,
      medianWpm: r.summary!.medianWpm,
      goalsCovered: r.evaluation ? r.evaluation.goals_covered.filter(Boolean).length : null,
      goals: r.evaluation ? r.evaluation.goals_covered.length : null,
    }));
}
