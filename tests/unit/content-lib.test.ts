import { describe, expect, it } from "vitest";
import { type Cell, drawCells, ItemSchema, requestParams, SYSTEM, toItemRow, userPrompt } from "../../scripts/content-lib";
import { FUNCTIONS, SITUATIONS } from "../../scripts/content-profile";
import { CONTENT_PROMPT_VERSION } from "@/lib/config";

function rng(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

describe("drawCells", () => {
  it("draws the requested number of valid cells, about 60 % translation", () => {
    const cells = drawCells(300, new Map(), rng(42));
    expect(cells).toHaveLength(300);
    const share = cells.filter((c) => c.mode === "translation").length / cells.length;
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.75);
    for (const c of cells) expect(c.level).toBeGreaterThanOrEqual(1);
  });

  it("spreads combinations: every situation shows up in a 300-item run", () => {
    const cells = drawCells(300, new Map(), rng(5));
    const used = new Set(cells.map((c) => c.situation.key));
    for (const s of SITUATIONS) expect(used.has(s.key)).toBe(true);
  });

  it("quick answers lean towards job-interview questions", () => {
    const cells = drawCells(400, new Map(), rng(11)).filter((c) => c.mode === "quick_answer");
    const interview = cells.filter((c) => c.situation.key === "interview").length / cells.length;
    expect(interview).toBeGreaterThan(1 / SITUATIONS.length);
  });

  it("records what it used so later rounds balance against it", () => {
    const used = new Map<string, number>();
    drawCells(20, used, rng(2));
    const total = [...used.entries()].filter(([k]) => k.split("|").length === 2 && !k.startsWith("g|")).reduce((s, [, n]) => s + n, 0);
    expect(total).toBe(20);
  });
});

describe("prompts", () => {
  const cell: Cell = { mode: "translation", situation: SITUATIONS[0], fn: { key: "explain", label: "explain" }, grammar: "past simple", level: 2 };

  it("lists the cell and sentences to avoid", () => {
    const p = userPrompt(cell, ["Already used one."]);
    expect(p).toContain("Exercise type: translation");
    expect(p).toContain("Situation: daily standup");
    expect(p).toContain("Level: 2");
    expect(p).toContain("- Already used one.");
    expect(userPrompt(cell, [])).toContain("Avoid: (nothing yet)");
  });

  it("leaves room for the model's thinking before the JSON (regression: 4 000 tokens could cut items off)", () => {
    const cell = drawCells(1, new Map(), rng(3))[0];
    expect(requestParams(cell, [], "claude-opus-5-5").max_tokens).toBeGreaterThanOrEqual(16000);
  });

  it("the system prompt forbids real company names", () => {
    expect(SYSTEM).toMatch(/Never invent or mention real company names/);
  });
});

describe("toItemRow", () => {
  const cell: Cell = { mode: "quick_answer", situation: SITUATIONS[9], fn: FUNCTIONS[0], grammar: "g", level: 3 };
  const item = ItemSchema.parse({
    prompt: "  What did you ship last sprint? ",
    context: " Pohovor. ",
    meaning_units: [{ type: "point", value: "feature" }],
    reference_answers: [" One. ", "Two.", "Three.", "Four."],
    target_phrase: " ship a feature ",
    tags: ["interview"],
  });

  it("trims, keeps at most three references and stamps model and prompt version", () => {
    const row = toItemRow(cell, item, "claude-opus-5-5");
    expect(row).toMatchObject({
      mode: "quick_answer",
      prompt: "What did you ship last sprint?",
      context: "Pohovor.",
      situation: "interview",
      reference_answers: ["One.", "Two.", "Three."],
      target_phrase: "ship a feature",
      source: "generated",
      generator_model: "claude-opus-5-5",
      generator_prompt_version: CONTENT_PROMPT_VERSION,
    });
  });

  it("drops items with fewer than two references or no prompt", () => {
    expect(toItemRow(cell, { ...item, reference_answers: ["Only one.", "  "] }, "m")).toBeNull();
    expect(toItemRow(cell, { ...item, prompt: " " }, "m")).toBeNull();
  });
});
