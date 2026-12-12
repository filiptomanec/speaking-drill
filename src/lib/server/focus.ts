import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { MODELS } from "@/lib/config";
import {
  countedTopics,
  FOCUS_MIN_ANSWERS,
  type FocusAttempt,
  type FocusTopic,
  type FocusWindow,
  focusWindow,
  phraseUsage,
  pickPracticeItems,
  type PracticeCandidate,
  repeatedFixes,
  weakSituations,
} from "@/lib/focus";
import {
  buildFocusInput,
  costUsd,
  FOCUS_MAX_OUTPUT_TOKENS,
  FOCUS_MONTHLY_BUDGET_USD,
  FOCUS_PENDING_STALE_MS,
  FOCUS_PROMPT_VERSION,
  FOCUS_SYSTEM_PROMPT,
  type FocusAiOutput,
  FocusAiSchema,
  type FocusInsightResult,
  type FocusLists,
  focusRefreshDue,
  resolveFocusOutput,
  type TokenUsage,
  worstCaseCostUsd,
} from "@/lib/focus-ai";
import { pragueMidnight, pragueParts } from "@/lib/stats";
import { fakesEnabled } from "@/lib/test-mode";

type InputMode = "voice" | "text";

// --- data ----------------------------------------------------------------------------------

/** Graded answers of the last 60 days with their sentence (enough for the window and an idle week). */
export async function loadFocusAttempts(inputMode: InputMode): Promise<FocusAttempt[]> {
  const a = schema.attempts;
  const i = schema.items;
  const rows = await db
    .select({
      id: a.id,
      created_at: a.created_at,
      input_mode: a.input_mode,
      passed: a.passed,
      excluded: a.excluded,
      response_text: a.response_text,
      grade: a.grade,
      item: { id: i.id, mode: i.mode, prompt: i.prompt, situation: i.situation, grammar_target: i.grammar_target, target_phrase: i.target_phrase, tags: i.tags },
    })
    .from(a)
    .innerJoin(i, eq(i.id, a.item_id))
    .where(and(eq(a.input_mode, inputMode), isNotNull(a.grade), gte(a.created_at, new Date(Date.now() - 60 * 86400000))))
    .orderBy(a.created_at)
    .limit(3000);
  return rows;
}

/** Active sentences with their review state, for building "Procvičit" sets. */
export async function loadPracticeCandidates(): Promise<PracticeCandidate[]> {
  const i = schema.items;
  const p = schema.itemProgress;
  const rows = await db
    .select({
      id: i.id,
      mode: i.mode,
      prompt: i.prompt,
      situation: i.situation,
      grammar_target: i.grammar_target,
      target_phrase: i.target_phrase,
      tags: i.tags,
      due_at: p.due_at,
      times_seen: p.times_seen,
    })
    .from(i)
    .leftJoin(p, eq(p.item_id, i.id))
    .where(eq(i.active, true))
    .limit(5000);
  return rows.map(({ due_at, times_seen, ...r }) => ({ ...r, due: due_at != null, seen: (times_seen ?? 0) > 0 }));
}

export function focusLists(candidates: PracticeCandidate[]): FocusLists {
  const count = (xs: string[]) => {
    const m = new Map<string, number>();
    for (const x of xs) if (x.trim()) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).map(([x]) => x);
  };
  return { grammarTargets: count(candidates.map((c) => c.grammar_target)), tags: count(candidates.flatMap((c) => c.tags)).slice(0, 80) };
}

async function insightRows(inputMode: InputMode) {
  const f = schema.focusInsights;
  return db.select().from(f).where(eq(f.input_mode, inputMode)).orderBy(desc(f.created_at)).limit(20);
}

/** Spent on these calls in the current calendar month (Europe/Prague). */
export async function monthSpendUsd(now = new Date()) {
  const p = pragueParts(now);
  const f = schema.focusInsights;
  const [row] = await db
    .select({ s: sql<string | number | null>`coalesce(sum(${f.cost_usd}), 0)` })
    .from(f)
    .where(and(gte(f.created_at, pragueMidnight(p.year, p.month, 1)), lt(f.created_at, nextMonth(now))));
  return Number(row?.s ?? 0);
}

/** Midnight (Prague) of the 1st of the month after `now`. */
function nextMonth(now: Date) {
  const p = pragueParts(now);
  return p.month === 12 ? pragueMidnight(p.year + 1, 1, 1) : pragueMidnight(p.year, p.month + 1, 1);
}

// --- the model -----------------------------------------------------------------------------

export type FocusAiResponse = { output: FocusAiOutput; usage: TokenUsage; model: string };
export interface FocusAi {
  analyze(system: string, user: string): Promise<FocusAiResponse>;
}

export class ClaudeFocusAi implements FocusAi {
  private client = new Anthropic();
  constructor(private model: string = MODELS.grader) {}

  async analyze(system: string, user: string): Promise<FocusAiResponse> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: FOCUS_MAX_OUTPUT_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "medium", format: betaZodOutputFormat(FocusAiSchema) },
    });
    const usage = response.usage as TokenUsage;
    const model = response.model ?? this.model;
    if (response.stop_reason === "refusal" || !response.parsed_output) {
      throw Object.assign(new Error(`Rozbor se nepovedl (stop_reason: ${response.stop_reason}).`), { usage, model });
    }
    return { output: response.parsed_output as FocusAiOutput, usage, model };
  }
}

/** Local tests: topics by category from the references it was given, at a token price. */
export class FakeFocusAi implements FocusAi {
  async analyze(_system: string, user: string): Promise<FocusAiResponse> {
    const byCat = new Map<string, string[]>();
    for (const m of user.matchAll(/(A\d+e\d+): "[^"]*" → "[^"]*" \((\w+),/g)) byCat.set(m[2], [...(byCat.get(m[2]) ?? []), m[1]]);
    const topics = [...byCat.entries()]
      .filter(([, r]) => r.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 3)
      .map(([cat, errors]) => ({
        title: `Téma ${cat}`,
        rule: [`*${cat}* = pravidlo od AI`, "druhý řádek pravidla"],
        errors,
        grammar_targets: [],
        tags: cat === "article" ? ["articles"] : [],
      }));
    return {
      output: { topics, summary: "Shrnutí týdne od testovací AI." },
      usage: { input_tokens: Math.round(user.length / 3), output_tokens: 800 },
      model: "claude-sonnet-5-5",
    };
  }
}

let testAi: FocusAi | null | undefined;
/** Integration tests swap the model (undefined = the normal choice). */
export function setFocusAiForTests(ai: FocusAi | null | undefined) {
  testAi = ai;
}

function getFocusAi(): FocusAi | null {
  if (testAi !== undefined) return testAi;
  if (fakesEnabled()) return new FakeFocusAi();
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return new ClaudeFocusAi();
}

// --- runs ----------------------------------------------------------------------------------

export type FocusRunOutcome = "done" | "failed" | "no_ai" | "budget" | "busy" | "not_due";

/**
 * One run for an input mode: checks again that it is due, records a pending row, asks the model,
 * stores the cards with their cost. Never throws (it runs after the response).
 */
export async function runFocusInsight(inputMode: InputMode, now = new Date()): Promise<FocusRunOutcome> {
  const f = schema.focusInsights;
  try {
    const attempts = await loadFocusAttempts(inputMode);
    const w = focusWindow(attempts, inputMode, now);
    if (!w) return "not_due";
    const total = attempts.filter((a) => !a.excluded).length;
    const rows = await insightRows(inputMode);
    if (!focusRefreshDue({ rows, windowAnswers: w.attempts.length, totalAnswers: total, minAnswers: FOCUS_MIN_ANSWERS, now })) return "not_due";
    const ai = getFocusAi();
    if (!ai) return "no_ai";
    const lists = focusLists(await loadPracticeCandidates());
    const input = buildFocusInput(w, lists);
    if ((await focusBudget(now, FOCUS_SYSTEM_PROMPT.length + input.text.length)).exhausted) return "budget";

    const [mine] = await db
      .insert(f)
      .values({ input_mode: inputMode, status: "pending", window_from: w.from, window_to: w.to, answer_count: w.attempts.length, total_answers: total, prompt_version: FOCUS_PROMPT_VERSION })
      .returning({ id: f.id, created_at: f.created_at });
    // Two visits at once: the older pending run wins.
    const others = await db
      .select({ id: f.id, created_at: f.created_at })
      .from(f)
      .where(and(eq(f.input_mode, inputMode), eq(f.status, "pending"), gte(f.created_at, new Date(now.getTime() - FOCUS_PENDING_STALE_MS))));
    if (others.some((o) => o.id !== mine.id && (o.created_at < mine.created_at || (o.created_at.getTime() === mine.created_at.getTime() && o.id < mine.id)))) {
      await db.delete(f).where(eq(f.id, mine.id));
      return "busy";
    }

    try {
      const res = await ai.analyze(FOCUS_SYSTEM_PROMPT, input.text);
      const result = resolveFocusOutput(res.output, input.refs, lists);
      await db
        .update(f)
        .set({
          status: "done",
          finished_at: new Date(),
          result,
          model: res.model,
          input_tokens: res.usage.input_tokens,
          output_tokens: res.usage.output_tokens,
          cost_usd: costUsd(res.model, res.usage),
        })
        .where(eq(f.id, mine.id));
      return "done";
    } catch (e) {
      // A failed call may still have used tokens: they count against the budget.
      const extra = e as { usage?: TokenUsage; model?: string };
      await db
        .update(f)
        .set({
          status: "failed",
          finished_at: new Date(),
          error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
          model: extra.model ?? null,
          input_tokens: extra.usage?.input_tokens ?? null,
          output_tokens: extra.usage?.output_tokens ?? null,
          cost_usd: extra.usage ? costUsd(extra.model ?? "", extra.usage) : 0,
        })
        .where(eq(f.id, mine.id));
      console.error("[focus] run failed", e);
      return "failed";
    }
  } catch (e) {
    console.error("[focus] run crashed", e);
    return "failed";
  }
}

// --- what the page shows -------------------------------------------------------------------

export type FocusCard = Omit<FocusTopic, "practice"> & { practiceIds: string[] };
export type FocusView =
  | { state: "empty" }
  | { state: "few"; count: number }
  | {
      state: "ready";
      window: FocusWindow;
      cards: FocusCard[];
      fromAi: boolean;
      fixes: (ReturnType<typeof repeatedFixes>[number] & { practiceIds: string[] })[];
      phrases: ReturnType<typeof phraseUsage> & { practiceIds: string[] };
      situations: (ReturnType<typeof weakSituations>[number] & { practiceIds: string[] })[];
      summary: { state: "ready"; text: string; at: Date } | { state: "writing" } | { state: "none"; reason: "budget" | "no_ai" | "failed" | "later" };
      /** This month's AI spend (null without the AI part). */
      budget: FocusBudget | null;
      lastAiAt: Date | null;
    };

/**
 * Everything for the section, without waiting for the model: the stored run (if any) or the
 * counted points. `refresh` says whether a new run should start after the response.
 */
export async function loadFocusView(inputMode: InputMode, now = new Date()): Promise<{ view: FocusView; refresh: boolean }> {
  const [attempts, candidates, rows] = await Promise.all([loadFocusAttempts(inputMode), loadPracticeCandidates(), insightRows(inputMode)]);
  const w = focusWindow(attempts, inputMode, now);
  if (!w) return { view: { state: "empty" }, refresh: false };
  if (w.attempts.length < FOCUS_MIN_ANSWERS) return { view: { state: "few", count: w.attempts.length }, refresh: false };

  const total = attempts.filter((a) => !a.excluded).length;
  const refresh = focusRefreshDue({ rows, windowAnswers: w.attempts.length, totalAnswers: total, minAnswers: FOCUS_MIN_ANSWERS, now });
  const done = rows.find((r) => r.status === "done" && r.result);
  const stored = done?.result as FocusInsightResult | undefined;
  const pick = (spec: Parameters<typeof pickPracticeItems>[0]) => pickPracticeItems(spec, candidates);

  const cards: FocusCard[] =
    stored && stored.topics.length > 0
      ? stored.topics.map((t) => ({ ...t, practiceIds: pick({ itemIds: t.itemIds ?? t.examples.map((e) => e.itemId), grammarTargets: t.grammarTargets, tags: t.tags }) }))
      : countedTopics(w).map(({ practice, ...t }) => ({ ...t, practiceIds: pick(practice) }));

  const phrases = phraseUsage(w);
  const pending = rows.some((r) => r.status === "pending" && now.getTime() - r.created_at.getTime() < FOCUS_PENDING_STALE_MS);
  const lastFailed = rows[0]?.status === "failed";
  const ai = !!getFocusAi();
  const budget = ai ? await focusBudget(now) : null;
  let summary: Extract<FocusView, { state: "ready" }>["summary"];
  if (pending || (refresh && ai && !budget!.exhausted)) summary = { state: "writing" };
  else if (stored?.summary) summary = { state: "ready", text: stored.summary, at: done!.finished_at ?? done!.created_at };
  else if (!ai) summary = { state: "none", reason: "no_ai" };
  else if (budget!.exhausted) summary = { state: "none", reason: "budget" };
  else summary = { state: "none", reason: lastFailed ? "failed" : "later" };

  return {
    view: {
      state: "ready",
      window: w,
      cards,
      fromAi: !!stored && stored.topics.length > 0,
      fixes: repeatedFixes(w).map((f) => ({ ...f, practiceIds: pick({ itemIds: f.itemIds }) })),
      phrases: { ...phrases, practiceIds: pick({ itemIds: phraseUsage(w, 20).unused.map((p) => p.itemId) }) },
      situations: weakSituations(w).map((s) => ({ ...s, practiceIds: pick({ situation: s.situation }) })),
      summary,
      budget,
      lastAiAt: done ? (done.finished_at ?? done.created_at) : null,
    },
    refresh: refresh && ai && !budget!.exhausted,
  };
}

export type FocusBudget = { spentUsd: number; limitUsd: number; exhausted: boolean; resetsAt: Date };

/**
 * This month's spend against the budget. Exhausted when one more run could go over it
 * (a typical input of ~13k tokens plus the full output allowance at the grader's price).
 */
export async function focusBudget(now = new Date(), promptChars = 40_000): Promise<FocusBudget> {
  const spentUsd = await monthSpendUsd(now);
  const resetsAt = nextMonth(now);
  return { spentUsd, limitUsd: FOCUS_MONTHLY_BUDGET_USD, exhausted: spentUsd + worstCaseCostUsd(promptChars) > FOCUS_MONTHLY_BUDGET_USD, resetsAt };
}
