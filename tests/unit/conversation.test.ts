import { describe, expect, it } from "vitest";
import { MAX_TURNS, MIN_TURNS, summarize, turnMetrics } from "@/lib/conversation";
import { SCENARIOS } from "@/lib/conversation-scenarios";
import { controlNote, enforceEnd, fitEvaluation } from "@/lib/grading/conversation-ai";
import { SITUATION_CS } from "@/lib/situations";
import type { TranscriptWord } from "@/lib/transcription/types";

const w = (word: string, start: number): TranscriptWord => ({ word, punctuated_word: word, start, end: start + 0.3, confidence: 0.9 });

describe("turnMetrics", () => {
  it("measures the reaction from the question to the first real word (fillers left out)", () => {
    const m = turnMetrics([w("um", 0.4), w("so", 1.2), w("we", 1.5)], 300);
    expect(m.reactionMs).toBe(1500);
  });
  it("never goes below zero and is unknown without an offset or words", () => {
    expect(turnMetrics([w("so", 0.1)], -400).reactionMs).toBe(0);
    expect(turnMetrics([w("so", 0.1)], null).reactionMs).toBeNull();
    expect(turnMetrics([], 200).reactionMs).toBeNull();
  });
});

describe("summarize", () => {
  it("takes medians over answers and pauses over all words", () => {
    const base = turnMetrics([w("a", 1)], 0);
    const s = summarize([
      { ...base, reactionMs: 1000, wordsPerMinute: 100, wordCount: 20, midPauseCount: 1 },
      { ...base, reactionMs: 3000, wordsPerMinute: 120, wordCount: 30, midPauseCount: 2 },
      { ...base, reactionMs: null, wordsPerMinute: 140, wordCount: 50, midPauseCount: 0 },
    ]);
    expect(s).toEqual({ turns: 3, medianReactionMs: 2000, medianWpm: 120, midPausesPer100: 3 });
  });
});

describe("the end of a conversation", () => {
  it("is never before the minimum and always at the maximum", () => {
    expect(enforceEnd({ message: "Bye.", done: true }, MIN_TURNS - 1)).toEqual({ message: "Bye.", done: false });
    expect(enforceEnd({ message: "Next?", done: false }, MAX_TURNS).done).toBe(true);
    expect(enforceEnd({ message: "Bye.", done: true }, MIN_TURNS)).toEqual({ message: "Bye.", done: true });
    expect(controlNote(1)).toMatch(/Do not close/);
    expect(controlNote(MIN_TURNS)).toMatch(/only if all goals/);
    expect(controlNote(MAX_TURNS)).toMatch(/Close the conversation now/);
  });
});

describe("fitEvaluation", () => {
  it("fits the lists to the answers and goals", () => {
    const e = fitEvaluation(
      { summary_cs: "x", answers: [{ answered: "no", note_cs: "y" }], goals_covered: [true, true, true, true, true], fixes: Array(5).fill({ said: "a", better: "b", explanation_cs: "c" }), phrases: [] },
      2,
      4,
    );
    expect(e.answers).toEqual([{ answered: "no", note_cs: "y" }, { answered: "yes", note_cs: "" }]);
    expect(e.goals_covered).toHaveLength(4);
    expect(e.fixes).toHaveLength(3);
  });
});

describe("scenarios", () => {
  it("have unique ids, known situations, Czech goals for every goal and a question to open", () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) {
      expect(SITUATION_CS, s.id).toHaveProperty(s.situation);
      expect(s.goals_cs, s.id).toHaveLength(s.goals.length);
      expect(s.goals.length, s.id).toBeLessThanOrEqual(MIN_TURNS);
      expect(s.opening.trim().endsWith("?"), s.id).toBe(true);
    }
    expect(SCENARIOS.some((s) => s.topic === "interview")).toBe(true);
    expect(SCENARIOS.some((s) => s.topic === "team")).toBe(true);
  });
});
