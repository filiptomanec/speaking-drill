import { describe, expect, it } from "vitest";
import {
  countedTopics,
  type FocusAttempt,
  focusWindow,
  phraseUsage,
  pickPracticeItems,
  type PracticeCandidate,
  repeatedFixes,
  usedPhrase,
  weakSituations,
} from "@/lib/focus";
import { budgetLabel, buildFocusInput, costUsd, focusRefreshDue, parseBudget, resolveFocusOutput, worstCaseCostUsd } from "@/lib/focus-ai";
import type { Grade, GradeError } from "@/lib/types";

const NOW = new Date("2026-12-12T20:00:00Z");
const DAY = 86400000;

const err = (span: string, correction: string, category: GradeError["category"] = "preposition", severity: GradeError["severity"] = "noticeable"): GradeError => ({
  span,
  correction,
  category,
  severity,
  explanation_cs: `proč ${correction}`,
});
const grade = (errors: GradeError[] = [], avoided = false): Grade => ({
  meaning: "full",
  meaning_note_cs: "",
  errors,
  naturalness: "natural",
  target_sentence: "",
  natural_idiomatic: "",
  phrase_to_remember: { phrase: "", explanation_cs: "" },
  avoided_hard_part: avoided,
  avoided_note_cs: "",
});
let n = 0;
const att = (over: Partial<FocusAttempt> & { errors?: GradeError[]; daysAgo?: number; situation?: string; phrase?: string } = {}): FocusAttempt => {
  n++;
  return {
    id: `a${n}`,
    created_at: new Date(NOW.getTime() - (over.daysAgo ?? 1) * DAY + n * 1000),
    input_mode: "voice",
    passed: true,
    excluded: false,
    response_text: "something",
    grade: grade(over.errors ?? []),
    item: {
      id: `i${n}`,
      mode: "translation",
      prompt: "Věta.",
      situation: over.situation ?? "standup",
      grammar_target: "",
      target_phrase: over.phrase ?? "",
      tags: [],
    },
    ...over,
  };
};

describe("the window", () => {
  it("is the last 7 days of graded, not excluded answers of one input mode", () => {
    const list = [att(), att({ daysAgo: 8 }), att({ excluded: true }), att({ grade: null }), att({ input_mode: "text" }), att({ daysAgo: -1 })];
    const w = focusWindow(list, "voice", NOW)!;
    expect(w.idle).toBe(false);
    expect(w.attempts.map((a) => a.id)).toEqual([list[0].id]);
  });

  it("without answers in the last 7 days it is the week up to his last answer, marked idle", () => {
    const list = [att({ daysAgo: 12 }), att({ daysAgo: 15 }), att({ daysAgo: 30 })];
    const w = focusWindow(list, "voice", NOW)!;
    expect(w.idle).toBe(true);
    expect(w.attempts.map((a) => a.id).sort()).toEqual([list[0].id, list[1].id].sort());
  });

  it("is null without any answer", () => {
    expect(focusWindow([att({ input_mode: "text" })], "voice", NOW)).toBeNull();
  });
});

describe("counted points (no AI)", () => {
  it("group by category, leave out cosmetic, order by count × severity, need two mistakes", () => {
    const w = focusWindow(
      [
        att({ errors: [err("in few hours", "in a few hours", "article")] }),
        att({ errors: [err("in few hours", "in a few hours", "article")] }),
        att({ errors: [err("at Friday", "by Friday", "preposition", "blocks_understanding")] }),
        att({ errors: [err("until tomorrow", "by tomorrow", "preposition")] }),
        att({ errors: [err("the", "a", "article", "cosmetic"), err("goed", "went", "tense")] }),
        att({ errors: [err("x", "y", "word_order", "cosmetic"), err("z", "w", "word_order", "cosmetic")] }),
      ],
      "voice",
      NOW,
    )!;
    const topics = countedTopics(w);
    expect(topics.map((t) => [t.title, t.count])).toEqual([
      ["Předložky", 2], // 3 + 1
      ["Členy a / an / the", 2], // 1 + 1
    ]);
    // One example per pair, the most frequent first; its text is the stored one.
    expect(topics[1].examples).toHaveLength(1);
    expect(topics[1].examples[0]).toMatchObject({ span: "in few hours", correction: "in a few hours", explanation: "proč in a few hours" });
    expect(topics[1].rule).toBeNull();
    expect(topics[1].practice.tags).toEqual(["articles"]);
  });

  it("repeated fixes: the same correction twice or more", () => {
    const w = focusWindow(
      [att({ errors: [err("When", "if", "wrong_word")] }), att({ errors: [err("when", "If", "wrong_word")] }), att({ errors: [err("a", "b")] })],
      "voice",
      NOW,
    )!;
    expect(repeatedFixes(w)).toEqual([expect.objectContaining({ count: 2, correction: "If" })]);
  });

  it("target phrases: used when found in the answer, placeholders and ellipsis ignored", () => {
    expect(usedPhrase("Sure, is it okay if I use your branch?", "Is it okay if I use…")).toBe(true);
    expect(usedPhrase("Could you look into it?", "look into sth")).toBe(true);
    expect(usedPhrase("I will check it.", "look into sth")).toBe(false);
    const w = focusWindow(
      [
        att({ phrase: "by Friday", response_text: "We finish by Friday." }),
        att({ phrase: "look into sth", response_text: "I check it." }),
        att({ phrase: "", response_text: "x" }),
        att({ grade: grade([], true), phrase: "roll back" }),
      ],
      "voice",
      NOW,
    )!;
    const u = phraseUsage(w);
    expect(u).toMatchObject({ used: 1, total: 3, avoided: 1 });
    expect(u.unused.map((p) => p.phrase)).toEqual(["roll back", "look into sth"]);
  });

  it("weak situations: at least 3 answers and below his overall rate", () => {
    const list = [
      ...[true, false, false].map((passed) => att({ situation: "one_on_one", passed })),
      ...[true, true, true, true].map((passed) => att({ situation: "standup", passed })),
      ...[false, false].map((passed) => att({ situation: "incident", passed })),
    ];
    expect(weakSituations(focusWindow(list, "voice", NOW)!)).toEqual([{ situation: "one_on_one", passed: 1, total: 3 }]);
  });
});

describe("the Procvičit set", () => {
  const c = (id: string, over: Partial<PracticeCandidate> = {}): PracticeCandidate => ({
    id,
    mode: "translation",
    prompt: "",
    situation: "standup",
    grammar_target: "",
    target_phrase: "",
    tags: [],
    due: false,
    seen: false,
    ...over,
  });

  it("starts with the sentences where the mistake happened, then same grammar or tag: due, new, then seen", () => {
    const all = [
      c("e1"),
      c("e2"),
      c("seen", { tags: ["articles"], seen: true }),
      c("new", { grammar_target: "Articles a / an / the" }),
      c("due", { tags: ["Articles"], due: true, seen: true }),
      c("other", { tags: ["standup"] }),
    ];
    const ids = pickPracticeItems({ itemIds: ["e2", "missing", "e1", "e2"], grammarTargets: ["articles a / an / the"], tags: ["articles"] }, all, 8, () => 0.5);
    expect(ids).toEqual(["e2", "e1", "due", "new", "seen"]);
  });

  it("has at most 8 sentences; a topic with few sentences gives a shorter set", () => {
    const many = Array.from({ length: 20 }, (_, i) => c(`t${i}`, { tags: ["quantifiers"] }));
    expect(pickPracticeItems({ tags: ["quantifiers"] }, many)).toHaveLength(8);
    expect(pickPracticeItems({ tags: ["nothing like it"] }, many)).toEqual([]);
    expect(pickPracticeItems({ situation: "incident" }, [c("x", { situation: "incident" })])).toEqual(["x"]);
  });
});

describe("the AI part", () => {
  const w = () =>
    focusWindow(
      [
        att({ errors: [err("until tomorrow", "by tomorrow"), err("the", "a", "article", "cosmetic")] }),
        att({ errors: [err("at Friday", "by Friday", "preposition", "blocks_understanding")] }),
        att({ errors: [] }),
        att({ errors: [err("until tomorrow", "by tomorrow")] }),
      ],
      "voice",
      NOW,
    )!;

  it("the input lists only real mistakes with references, and the lists to choose from", () => {
    const { text, refs } = buildFocusInput(w(), { grammarTargets: ["prepositions of time"], tags: ["prepositions"] });
    expect(text).toContain('A1e1: "until tomorrow" → "by tomorrow" (preposition, znatelná)');
    expect(text).toContain("brání porozumění");
    expect(text).not.toContain('"the"');
    expect(text).not.toMatch(/^A3 /m);
    expect(text).toContain("grammar_targets (vyber z): prepositions of time");
    expect([...refs.keys()]).toEqual(["A1e1", "A2e1", "A4e1"]);
  });

  it("cards take examples from the stored grades; made-up references, lists and empty topics are dropped", () => {
    const { refs } = buildFocusInput(w(), { grammarTargets: ["prepositions of time"], tags: [] });
    const result = resolveFocusOutput(
      {
        topics: [
          { title: "by × until", rule: ["*by* Friday = nejpozději v pátek", "*until* Friday = až do pátku", "třetí řádek"], errors: ["A1e1", "A4e1", "A2e1", "A99e1"], grammar_targets: ["Prepositions of time", "invented"], tags: ["nope"] },
          { title: "Nic", rule: ["x"], errors: ["A77e2"], grammar_targets: [], tags: [] },
        ],
        summary: "  Krátké   shrnutí. ",
      },
      refs,
      { grammarTargets: ["prepositions of time"], tags: [] },
    );
    expect(result.summary).toBe("Krátké shrnutí.");
    expect(result.topics).toHaveLength(1);
    const t = result.topics[0];
    expect(t.count).toBe(3);
    expect(t.examples.map((e) => `${e.span}→${e.correction}`)).toEqual(["until tomorrow→by tomorrow", "at Friday→by Friday"]);
    expect(t.rule).toEqual(["*by* Friday = nejpozději v pátek", "*until* Friday = až do pátku"]);
    expect(t.grammarTargets).toEqual(["prepositions of time"]);
    expect(t.tags).toEqual([]);
  });

  it("cost from real usage; unknown models at the dearest price", () => {
    expect(costUsd("claude-sonnet-5-5", { input_tokens: 10_000, output_tokens: 2_000 })).toBeCloseTo(0.04, 6);
    expect(costUsd("claude-sonnet-5-5", { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 10_000 })).toBeCloseTo(0.002, 6);
    expect(costUsd("mystery", { input_tokens: 1_000_000, output_tokens: 0 })).toBe(5);
    expect(worstCaseCostUsd(30_000)).toBeGreaterThan(costUsd("claude-sonnet-5-5", { input_tokens: 10_000, output_tokens: 6_000 }));
  });

  it("the budget: one env value, 2 USD when missing or not a number; shown as \"0,03 z 2 USD\"", () => {
    expect(parseBudget(undefined)).toBe(2);
    expect(parseBudget("")).toBe(2);
    expect(parseBudget("5")).toBe(5);
    expect(parseBudget(" 1,5 ")).toBe(1.5);
    expect(parseBudget("0")).toBe(0);
    expect(parseBudget("abc")).toBe(2);
    expect(parseBudget("-1")).toBe(2);
    expect(budgetLabel(0.0318, 2)).toBe("0,03 z 2 USD");
    expect(budgetLabel(1.9, 2.5)).toBe("1,90 z 2,5 USD");
    // One more run at the grader's price: ~13k tokens in, the full output allowance.
    expect(worstCaseCostUsd(40_000)).toBeCloseTo((40_000 / 3) * 2e-6 + 16_000 * 10e-6, 6);
  });

  it("a new run: 20 answers needed; then 20 new ones and a day; nothing while one runs or right after a failure", () => {
    const base = { windowAnswers: 30, totalAnswers: 146, minAnswers: 20, now: NOW };
    const ago = (h: number) => new Date(NOW.getTime() - h * 3600000);
    expect(focusRefreshDue({ ...base, rows: [], windowAnswers: 19 })).toBe(false);
    expect(focusRefreshDue({ ...base, rows: [] })).toBe(true);
    expect(focusRefreshDue({ ...base, rows: [{ status: "done", created_at: ago(30), total_answers: 130 }] })).toBe(false); // 16 new
    expect(focusRefreshDue({ ...base, rows: [{ status: "done", created_at: ago(30), total_answers: 126 }] })).toBe(true);
    expect(focusRefreshDue({ ...base, rows: [{ status: "done", created_at: ago(5), total_answers: 100 }] })).toBe(false); // too fresh
    expect(focusRefreshDue({ ...base, rows: [{ status: "pending", created_at: ago(0.05), total_answers: 100 }] })).toBe(false);
    expect(focusRefreshDue({ ...base, rows: [{ status: "pending", created_at: ago(1), total_answers: 100 }] })).toBe(true); // dead run
    expect(focusRefreshDue({ ...base, rows: [{ status: "failed", created_at: ago(0.5), total_answers: 100 }] })).toBe(false);
    expect(focusRefreshDue({ ...base, rows: [{ status: "failed", created_at: ago(2), total_answers: 100 }] })).toBe(true);
  });
});
