import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as sessions } from "@/app/api/sessions/route";
import { type FocusAi, loadFocusView, monthSpendUsd, runFocusInsight, setFocusAiForTests } from "@/lib/server/focus";
import { FOCUS_MONTHLY_BUDGET_USD } from "@/lib/focus-ai";
import type { GradeError } from "@/lib/types";
import { call, db, items, newSession, schema } from "./helpers";

const NOW = new Date("2026-12-12T20:00:00Z");

const err = (span: string, correction: string, category: GradeError["category"], severity: GradeError["severity"] = "noticeable"): GradeError => ({
  span,
  correction,
  category,
  severity,
  explanation_cs: `Uložené vysvětlení: ${correction}.`,
});

/** `n` graded spoken answers in the last days; every third one has "until tomorrow → by tomorrow", every fourth an article. */
async function history(n: number, at = NOW) {
  const all = await items();
  const s = await newSession("translation", "voice");
  const rows = Array.from({ length: n }, (_, i) => {
    const errors: GradeError[] = [];
    if (i % 3 === 0) errors.push(err("until tomorrow", "by tomorrow", "preposition"));
    if (i % 4 === 0) errors.push(err("in few hours", "in a few hours", "article"));
    const item = all[i % all.length];
    return {
      session_id: s.id,
      item_id: item.id,
      mode: item.mode,
      input_mode: "voice" as const,
      is_new_item: true,
      response_text: "answer",
      passed: i % 5 !== 0,
      on_time: true,
      grade: {
        meaning: "full" as const,
        meaning_note_cs: "",
        errors,
        naturalness: "natural" as const,
        target_sentence: "x",
        natural_idiomatic: "x",
        phrase_to_remember: { phrase: "", explanation_cs: "" },
        avoided_hard_part: false,
        avoided_note_cs: "",
      },
      created_at: new Date(at.getTime() - 3600000 - i * 60000),
    };
  });
  await db.insert(schema.attempts).values(rows);
}

/** A model that groups the references it is shown by category; records what it was asked. */
function fakeAi(opts: { fail?: boolean; usage?: { input_tokens: number; output_tokens: number } } = {}) {
  const calls: string[] = [];
  const ai: FocusAi = {
    async analyze(_system, user) {
      calls.push(user);
      if (opts.fail) throw Object.assign(new Error("overloaded"), { usage: { input_tokens: 5000, output_tokens: 0 }, model: "claude-sonnet-5-5" });
      const refs = (cat: string) => [...user.matchAll(new RegExp(`(A\\d+e\\d+): "[^"]*" → "[^"]*" \\(${cat},`, "g"))].map((m) => m[1]);
      return {
        output: {
          topics: [
            { title: "by × until", rule: ["*by* Friday = nejpozději v pátek", "*until* Friday = až do pátku"], errors: [...refs("preposition"), "A999e1"], grammar_targets: [], tags: ["prepositions"] },
            { title: "Členy", rule: ["*a few* = pár · *few* = málo"], errors: refs("article"), grammar_targets: [], tags: [] },
          ],
          summary: "Nejvíc ti utíká by × until.",
        },
        usage: opts.usage ?? { input_tokens: 12_000, output_tokens: 3_000 },
        model: "claude-sonnet-5-5",
      };
    },
  };
  return { ai, calls };
}

beforeEach(async () => {
  await db.delete(schema.focusInsights);
  await db.delete(schema.attempts);
  await db.delete(schema.sessions);
});
afterEach(() => setFocusAiForTests(undefined));

describe("Na co se zaměřit", () => {
  it("under 20 answers: no points and no AI call", async () => {
    await history(12);
    const { ai, calls } = fakeAi();
    setFocusAiForTests(ai);
    const { view, refresh } = await loadFocusView("voice", NOW);
    expect(view).toEqual({ state: "few", count: 12 });
    expect(refresh).toBe(false);
    expect(await runFocusInsight("voice", NOW)).toBe("not_due");
    expect(calls).toHaveLength(0);
  });

  it("counted points show at once; the AI run is stored with its cost and then replaces them", async () => {
    await history(30);
    const { ai, calls } = fakeAi();
    setFocusAiForTests(ai);

    const first = await loadFocusView("voice", NOW);
    expect(first.refresh).toBe(true);
    if (first.view.state !== "ready") throw new Error("not ready");
    expect(first.view.fromAi).toBe(false);
    expect(first.view.cards.map((c) => c.title)).toEqual(["Předložky", "Členy a / an / the"]);
    // Without the AI the rule is the stored explanation of the example.
    expect(first.view.cards[0].rule).toBeNull();
    expect(first.view.cards[0].examples[0].explanation).toBe("Uložené vysvětlení: by tomorrow.");
    expect(first.view.summary).toEqual({ state: "writing" });
    expect(first.view.cards[0].practiceIds.length).toBeGreaterThan(0);
    expect(first.view.cards[0].practiceIds.length).toBeLessThanOrEqual(8);

    expect(await runFocusInsight("voice", NOW)).toBe("done");
    expect(calls).toHaveLength(1);
    const [row] = await db.select().from(schema.focusInsights);
    expect(row).toMatchObject({ status: "done", input_mode: "voice", answer_count: 30, total_answers: 30, input_tokens: 12_000, output_tokens: 3_000 });
    expect(row.cost_usd).toBeCloseTo(0.054, 6); // 12k × $2 + 3k × $10 per million
    const after = await loadFocusView("voice", NOW);
    expect(after.view.state === "ready" && after.view.budget).toMatchObject({ spentUsd: 0.054, exhausted: false });

    const second = await loadFocusView("voice", NOW);
    expect(second.refresh).toBe(false);
    if (second.view.state !== "ready") throw new Error("not ready");
    expect(second.view.fromAi).toBe(true);
    const card = second.view.cards[0];
    expect(card.title).toBe("by × until");
    expect(card.count).toBe(10); // the made-up reference is dropped
    expect(card.examples).toEqual([expect.objectContaining({ span: "until tomorrow", correction: "by tomorrow", explanation: "Uložené vysvětlení: by tomorrow." })]);
    expect(card.rule).toEqual(["*by* Friday = nejpozději v pátek", "*until* Friday = až do pátku"]);
    expect(second.view.summary).toMatchObject({ state: "ready", text: "Nejvíc ti utíká by × until." });

    // Not again until 20 more answers and a day later.
    expect(await runFocusInsight("voice", new Date(NOW.getTime() + 2 * 86400000))).toBe("not_due");
    await history(20, new Date(NOW.getTime() + 2 * 86400000));
    expect(await runFocusInsight("voice", new Date(NOW.getTime() + 2 * 86400000))).toBe("done");
    expect(calls).toHaveLength(2);
  });

  it("the monthly budget stops the calls; the counted points stay", async () => {
    await history(30);
    await db.insert(schema.focusInsights).values({
      input_mode: "text",
      status: "done",
      created_at: new Date(NOW.getTime() - 86400000),
      window_from: NOW,
      window_to: NOW,
      answer_count: 1,
      total_answers: 1,
      cost_usd: FOCUS_MONTHLY_BUDGET_USD - 0.01,
    });
    const { ai, calls } = fakeAi();
    setFocusAiForTests(ai);
    expect(await runFocusInsight("voice", NOW)).toBe("budget");
    expect(calls).toHaveLength(0);
    const { view } = await loadFocusView("voice", NOW);
    if (view.state !== "ready") throw new Error("not ready");
    expect(view.fromAi).toBe(false);
    expect(view.cards.length).toBeGreaterThan(0);
    expect(view.summary).toEqual({ state: "none", reason: "budget" });
    expect(view.budget).toEqual({ spentUsd: FOCUS_MONTHLY_BUDGET_USD - 0.01, limitUsd: FOCUS_MONTHLY_BUDGET_USD, exhausted: true, resetsAt: new Date("2026-12-31T23:00:00Z") });
    expect((await loadFocusView("voice", NOW)).refresh).toBe(false); // no run is even scheduled
  });

  it("spend from last month does not count", async () => {
    await db.insert(schema.focusInsights).values({
      input_mode: "voice",
      status: "done",
      created_at: new Date("2026-11-30T12:00:00Z"),
      window_from: NOW,
      window_to: NOW,
      answer_count: 1,
      total_answers: 1,
      cost_usd: 1.99,
    });
    expect(await monthSpendUsd(NOW)).toBe(0);
    // Nor a later month's (only matters for the fixed "now" of local tests).
    expect(await monthSpendUsd(new Date("2026-10-12T20:00:00Z"))).toBe(0);
    expect(await monthSpendUsd(new Date("2026-11-12T20:00:00Z"))).toBeCloseTo(1.99, 6);
  });

  it("a failed call is recorded with what it cost, no retry for an hour, and the page keeps the counted points", async () => {
    await history(30);
    const { ai, calls } = fakeAi({ fail: true });
    setFocusAiForTests(ai);
    expect(await runFocusInsight("voice", NOW)).toBe("failed");
    const [row] = await db.select().from(schema.focusInsights);
    expect(row).toMatchObject({ status: "failed", error: "overloaded" });
    expect(row.cost_usd).toBeCloseTo(0.01, 6);
    expect(await runFocusInsight("voice", new Date(NOW.getTime() + 10 * 60000))).toBe("not_due");
    expect(calls).toHaveLength(1);
    const { view } = await loadFocusView("voice", new Date(NOW.getTime() + 10 * 60000));
    if (view.state !== "ready") throw new Error("not ready");
    expect(view.fromAi).toBe(false);
    expect(view.summary).toEqual({ state: "none", reason: "failed" });
  });

  it("without an API key there is no run and the page says so", async () => {
    await history(30);
    setFocusAiForTests(null);
    expect(await runFocusInsight("voice", NOW)).toBe("no_ai");
    const { view, refresh } = await loadFocusView("voice", NOW);
    expect(refresh).toBe(false);
    if (view.state !== "ready") throw new Error("not ready");
    expect(view.summary).toEqual({ state: "none", reason: "no_ai" });
  });

  it("a run already going: the second one steps back", async () => {
    await history(30);
    await db.insert(schema.focusInsights).values({ input_mode: "voice", status: "pending", created_at: new Date(NOW.getTime() - 60000), window_from: NOW, window_to: NOW, answer_count: 30, total_answers: 30 });
    const { ai, calls } = fakeAi();
    setFocusAiForTests(ai);
    expect(await runFocusInsight("voice", NOW)).toBe("not_due");
    expect(calls).toHaveLength(0);
    const { view } = await loadFocusView("voice", NOW);
    if (view.state !== "ready") throw new Error("not ready");
    expect(view.summary).toEqual({ state: "writing" });
  });
});

describe("POST /api/sessions with a Procvičit set", () => {
  it("serves exactly those sentences in order, any mode, and skips unknown ones", async () => {
    const all = await items();
    const pick = [all[3], all[15], all[1]];
    const r = await call(sessions, { body: { inputMode: "text", itemIds: [...pick.map((i) => i.id), "00000000-0000-4000-8000-000000000000"] } });
    expect(r.status).toBe(200);
    expect((r.json.items as unknown as { id: string }[]).map((i) => i.id)).toEqual(pick.map((i) => i.id));
    const [row] = await db.select().from(schema.sessions);
    expect(row).toMatchObject({ id: r.json.sessionId, input_mode: "text" });
  });

  it.each([[{ inputMode: "text", itemIds: [] }], [{ inputMode: "text", itemIds: ["nope"] }], [{ inputMode: "x", itemIds: ["00000000-0000-4000-8000-000000000000"] }]])("rejects %o", async (body) => {
    expect((await call(sessions, { body })).status).toBe(400);
  });

  it("a set whose sentences are all gone says so", async () => {
    const r = await call(sessions, { body: { inputMode: "voice", itemIds: ["00000000-0000-4000-8000-000000000000"] } });
    expect(r.status).toBe(409);
  });
});
