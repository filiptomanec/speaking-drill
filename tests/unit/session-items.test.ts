import { describe, expect, it } from "vitest";
import { pickSessionItems, sessionTarget, shuffle, spreadSituations } from "@/lib/session-items";
import type { Item } from "@/lib/types";

function rng(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const situations = ["standup", "planning", "code_review", "incident"];
const item = (id: string, level: number, situation = situations[Number(id.replace(/\D/g, "")) % 4]): Item => ({
  id,
  mode: "translation",
  prompt: id,
  context: "",
  situation,
  communicative_function: "explain",
  grammar_target: "",
  level,
  meaning_units: [],
  reference_answers: ["a b", "c d"],
  target_phrase: "",
  tags: [],
});

const pool = Array.from({ length: 40 }, (_, i) => item(`i${i}`, (i % 5) + 1));

describe("sessionTarget", () => {
  it("fits the time plus three spares", () => {
    expect(sessionTarget("translation", 5)).toBe(9); // 300 s / 50 s + 3
    expect(sessionTarget("quick_answer", 10)).toBe(11); // 600 / 75 + 3
  });
});

describe("pickSessionItems", () => {
  it("takes up to half from the review queue, oldest first", () => {
    const due = pool.slice(0, 10);
    const seen = new Set(due.map((i) => i.id));
    const { items, dueCount } = pickSessionItems({ due, all: pool, seenIds: seen, target: 9, random: rng() });
    expect(dueCount).toBe(5);
    expect(items).toHaveLength(9);
    const ids = items.map((i) => i.id);
    for (const d of due.slice(0, 5)) expect(ids).toContain(d.id);
    for (const d of due.slice(5)) expect(ids).not.toContain(d.id);
  });

  it("fills the rest with never-seen items from the lowest levels", () => {
    const seen = new Set(["i0", "i5"]);
    const { items } = pickSessionItems({ due: [], all: pool, seenIds: seen, target: 8, random: rng(7) });
    expect(items.every((i) => !seen.has(i.id))).toBe(true);
    // 8 needed → drawn from the 16 easiest fresh items: 6 × level 1 (two were seen), 8 × level 2, 2 × level 3.
    expect(Math.max(...items.map((i) => i.level))).toBeLessThanOrEqual(3);
    expect(items.filter((i) => i.level <= 2).length).toBeGreaterThanOrEqual(6);
  });

  it("never repeats an item", () => {
    const due = pool.slice(0, 3);
    const { items } = pickSessionItems({ due, all: pool, seenIds: new Set(), target: 12, random: rng(3) });
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });

  it("recycles random items once everything is mastered", () => {
    const { items, dueCount } = pickSessionItems({ due: [], all: pool, seenIds: new Set(pool.map((i) => i.id)), target: 6, random: rng() });
    expect(items).toHaveLength(6);
    expect(dueCount).toBe(0);
  });

  it("returns nothing for an empty database", () => {
    expect(pickSessionItems({ due: [], all: [], seenIds: new Set(), target: 6 }).items).toEqual([]);
  });
});

describe("spreadSituations / shuffle", () => {
  it("avoids two items from the same situation in a row when possible", () => {
    const list = [item("a1", 1, "x"), item("a2", 1, "x"), item("a3", 1, "x"), item("b1", 1, "y"), item("b2", 1, "y"), item("c1", 1, "z")];
    const out = spreadSituations(list);
    for (let i = 1; i < out.length; i++) expect(out[i].situation).not.toBe(out[i - 1].situation);
  });

  it("keeps all items when spreading is impossible", () => {
    const list = [item("a1", 1, "x"), item("a2", 1, "x")];
    expect(spreadSituations(list)).toHaveLength(2);
  });

  it("shuffle is a permutation and leaves the input alone", () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, rng(9));
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});
