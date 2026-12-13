import { describe, expect, it } from "vitest";
import { MONOLOGUE_PROMPTS } from "@/lib/monologue-prompts";
import { phraseUsed, stuckPlaces, TAKE_LIMITS_MS, takeMetrics } from "@/lib/monologue";
import { SITUATION_CS } from "@/lib/situations";
import type { TranscriptWord } from "@/lib/transcription/types";

/** Words 0.3 s apart; `gaps` adds silence (s) before the word at that index. */
function said(text: string, gaps: Record<number, number> = {}): TranscriptWord[] {
  let t = 0.5;
  return text.split(" ").map((p, i) => {
    t += gaps[i] ?? 0;
    const w = { word: p.toLowerCase().replace(/[^a-z']/g, ""), punctuated_word: p, start: t, end: t + 0.25, confidence: 0.9 };
    t += 0.3;
    return w;
  });
}

describe("takeMetrics", () => {
  it("counts words without fillers, tempo, pauses inside and between sentences, runs", () => {
    // 12 words + 1 filler; a 1 s pause inside a sentence (before "migrate") and one after a full stop.
    const words = said("We had a bug. Then we um decided to migrate the whole screen.", { 4: 1, 8: 1 });
    const m = takeMetrics(words);
    expect(m.wordCount).toBe(12);
    expect(m.fillerCount).toBe(1);
    expect(m.pauseCount).toBe(2);
    expect(m.midPauseCount).toBe(1);
    expect(m.midPausesPer100).toBeCloseTo(8.3, 1);
    // runs: "We had a bug." (4) | "Then we um decided" (3 without the filler) | "to migrate … screen." (5)
    expect(m.meanRunWords).toBe(4);
    expect(m.longestPauseMs).toBe(1050);
    expect(m.wordsPerMinute).toBeGreaterThan(80);
  });

  it("is empty without words", () => {
    expect(takeMetrics([])).toMatchObject({ wordCount: 0, wordsPerMinute: null, midPausesPer100: null, meanRunWords: null, pauseCount: 0 });
  });

  it("leaves pauses per 100 words out of a very short take", () => {
    expect(takeMetrics(said("Yes I can")).midPausesPer100).toBeNull();
  });
});

describe("stuckPlaces", () => {
  it("shows the words around the longest pauses inside a sentence, in order", () => {
    const words = said("So we decided to migrate the screen. Then it was fine and we shipped it.", { 4: 2, 7: 3, 12: 1 });
    const places = stuckPlaces(words, 2);
    expect(places).toHaveLength(2);
    expect(places[0]).toContain("decided to ‖(2.0 s)‖ migrate");
    // The 3 s pause comes after a full stop: not a search for words.
    expect(places.join(" ")).not.toContain("3.0 s");
  });
});

describe("phraseUsed", () => {
  it.each([
    ["The main reason was that the API was slow", "The main reason was…", true],
    ["main reason was the API", "The main reason was…", true], // a dropped article
    ["that is why we decided to wait", "That's why we decided to…", true], // contraction
    ["the main and only reason was", "The main reason was…", true], // two extra words
    ["the reason is simple", "The main reason was…", false],
    ["we decided", "That's why we decided to…", false],
    ["", "The main reason was…", false],
  ])("%s / %s → %s", (text, phrase, expected) => {
    expect(phraseUsed(text, phrase)).toBe(expected);
  });
});

describe("prompts", () => {
  it("have unique ids, known situations and both topics", () => {
    expect(new Set(MONOLOGUE_PROMPTS.map((p) => p.id)).size).toBe(MONOLOGUE_PROMPTS.length);
    for (const p of MONOLOGUE_PROMPTS) expect(SITUATION_CS[p.situation], p.id).toBeTruthy();
    expect(MONOLOGUE_PROMPTS.some((p) => p.topic === "interview")).toBe(true);
    expect(MONOLOGUE_PROMPTS.some((p) => p.topic === "team")).toBe(true);
  });

  it("get less time each take", () => {
    expect([...TAKE_LIMITS_MS]).toEqual([...TAKE_LIMITS_MS].sort((a, b) => b - a));
  });
});
