import { describe, expect, it } from "vitest";
import { ON_TIME } from "@/lib/config";
import {
  countWords,
  isFiller,
  isOnTime,
  median,
  normalizeWord,
  REPEAT_PASS_SIMILARITY,
  referenceWordCount,
  repeatSimilarity,
  speechMetrics,
  typingMetrics,
} from "@/lib/metrics";
import type { TranscriptWord } from "@/lib/transcription/types";
import type { AttemptMetrics } from "@/lib/types";

const w = (word: string, start: number, end: number): TranscriptWord => ({ word, start, end, confidence: 0.9 });

const blank: AttemptMetrics = {
  firstWordLatencyMs: null,
  totalTimeMs: null,
  speechDurationMs: null,
  wordsPerMinute: null,
  msPerReferenceWord: null,
  pauseCount: null,
  longestPauseMs: null,
  fillerCount: null,
};

describe("speechMetrics", () => {
  const words = [w("um", 0.5, 0.8), w("we", 1.2, 1.4), w("need", 1.5, 1.8), w("to", 1.85, 1.95), w("uh", 2.0, 2.2), w("delay", 3.2, 3.6), w("it", 3.7, 3.9)];

  it("measures latency from the anchor to the first non-filler word", () => {
    const m = speechMetrics({ words, recordingOffsetMs: 300, referenceWordCount: 5, mode: "quick_answer" });
    expect(m.firstWordLatencyMs).toBe(300 + 1200);
    expect(m.totalTimeMs).toBe(300 + 3900);
    expect(m.speechDurationMs).toBe(3900 - 1200);
  });

  it("counts fillers, pauses over the threshold and the longest gap", () => {
    const m = speechMetrics({ words, recordingOffsetMs: 0, referenceWordCount: 5, mode: "quick_answer" });
    expect(m.fillerCount).toBe(2);
    // gaps: 0.4 (um→we), 0.1, 0.05, 0.05, 1.0 (uh→delay), 0.1 → two pauses ≥ 350 ms
    expect(m.pauseCount).toBe(2);
    expect(m.longestPauseMs).toBe(1000);
  });

  it("computes words per minute from content words only (5 words over 2.7 s)", () => {
    const m = speechMetrics({ words, recordingOffsetMs: 0, referenceWordCount: 5, mode: "quick_answer" });
    expect(m.wordsPerMinute).toBeCloseTo((5 / 2.7) * 60, 0);
  });

  it("has no tempo for fewer than three words", () => {
    const m = speechMetrics({ words: [w("yes", 1, 1.2), w("sure", 1.3, 1.6)], recordingOffsetMs: 0, referenceWordCount: 2, mode: "quick_answer" });
    expect(m.wordsPerMinute).toBeNull();
  });

  it("time per reference word only exists for translation", () => {
    const q = speechMetrics({ words, recordingOffsetMs: 100, referenceWordCount: 6, mode: "quick_answer" });
    const t = speechMetrics({ words, recordingOffsetMs: 100, referenceWordCount: 6, mode: "translation" });
    expect(q.msPerReferenceWord).toBeNull();
    expect(t.msPerReferenceWord).toBe(Math.round(4000 / 6));
  });

  it("returns empty metrics when only fillers were heard", () => {
    const m = speechMetrics({ words: [w("um", 0.5, 0.8)], recordingOffsetMs: 0, referenceWordCount: 3, mode: "translation" });
    expect(m).toMatchObject({ firstWordLatencyMs: null, totalTimeMs: null, wordsPerMinute: null, msPerReferenceWord: null, fillerCount: 1 });
  });

  it("respects a custom pause threshold", () => {
    const m = speechMetrics({ words, recordingOffsetMs: 0, referenceWordCount: 5, mode: "quick_answer", pauseThresholdMs: 900 });
    expect(m.pauseCount).toBe(1);
  });

  it("counts ~1 s hesitations in real Deepgram timestamps (word ends absorb part of the silence)", () => {
    // Deepgram nova-3 on `say` speech with real silences of 0.68 s, 1.02 s and 1.54 s.
    const real = [
      w("i", 0, 0.16), w("think", 0.16, 0.4), w("we", 0.4, 0.64), w("should", 0.64, 1.28),
      w("move", 1.52, 1.84), w("it", 1.84, 2.0), w("to", 2.0, 2.16), w("the", 2.16, 2.24), w("next", 2.24, 2.48), w("release", 2.48, 3.36),
      w("because", 3.84, 4.4), w("it", 4.4, 4.64), w("is", 4.64, 5.2),
      w("quite", 6.4, 6.72), w("risky", 6.72, 7.12),
    ];
    const m = speechMetrics({ words: real, recordingOffsetMs: 0, referenceWordCount: 10, mode: "translation" });
    // The 1.02 s and 1.54 s silences count; the 0.68 s one (gap 0.24 s) is just a breath.
    expect(m.pauseCount).toBe(2);
  });
});

describe("typingMetrics", () => {
  it("uses first key and total time; per-word time only for translation", () => {
    const typing = { firstKeyMs: 1500, totalMs: 9000, keystrokes: 40, pasteBlocked: 0 };
    expect(typingMetrics(typing, 6, "translation")).toMatchObject({ firstWordLatencyMs: 1500, totalTimeMs: 9000, msPerReferenceWord: 1500 });
    expect(typingMetrics(typing, 6, "quick_answer").msPerReferenceWord).toBeNull();
    expect(typingMetrics(typing, 0, "translation").msPerReferenceWord).toBeNull();
  });
});

describe("isOnTime", () => {
  it.each([
    ["quick_answer", "voice", { firstWordLatencyMs: ON_TIME.quickAnswerVoiceFirstWordMs }, true],
    ["quick_answer", "voice", { firstWordLatencyMs: ON_TIME.quickAnswerVoiceFirstWordMs + 1 }, false],
    ["quick_answer", "text", { firstWordLatencyMs: ON_TIME.quickAnswerTextFirstKeyMs }, true],
    ["quick_answer", "text", { firstWordLatencyMs: ON_TIME.quickAnswerTextFirstKeyMs + 1 }, false],
    ["translation", "voice", { msPerReferenceWord: ON_TIME.translationVoiceMsPerRefWord }, true],
    ["translation", "voice", { msPerReferenceWord: ON_TIME.translationVoiceMsPerRefWord + 1 }, false],
    ["translation", "text", { msPerReferenceWord: ON_TIME.translationTextMsPerRefWord }, true],
    ["translation", "text", { msPerReferenceWord: ON_TIME.translationTextMsPerRefWord + 1 }, false],
  ] as const)("%s / %s %o → %s", (mode, input, m, expected) => {
    expect(isOnTime(mode, input, { ...blank, ...m })).toBe(expected);
  });

  it("is unknown without the relevant timing", () => {
    expect(isOnTime("quick_answer", "voice", blank)).toBeNull();
    expect(isOnTime("translation", "text", { ...blank, firstWordLatencyMs: 100 })).toBeNull();
  });

  it("never counts a retried try, however fast", () => {
    expect(isOnTime("quick_answer", "voice", { ...blank, firstWordLatencyMs: 10, retried: true })).toBeNull();
    expect(isOnTime("translation", "text", { ...blank, msPerReferenceWord: 10, retried: true })).toBeNull();
  });
});

describe("repeatSimilarity", () => {
  it("is 1 for the same sentence regardless of case and punctuation", () => {
    expect(repeatSimilarity("We'll make it by Friday.", "we'll make it by friday")).toBe(1);
  });

  it("treats contractions and their long forms as equal", () => {
    expect(repeatSimilarity("I am not sure it is done", "I'm not sure it's done")).toBe(1);
    expect(repeatSimilarity("we will not make it", "we won't make it")).toBe(1);
    expect(repeatSimilarity("I don’t think so", "I do not think so")).toBe(1);
  });

  it("ignores filler words", () => {
    expect(repeatSimilarity("um we need to uh delay the release", "We need to delay the release")).toBe(1);
  });

  it("passes one small slip in a long sentence and fails a different sentence", () => {
    const target = "Could you take a look at the pull request when you have a moment";
    expect(repeatSimilarity("Could you take a look at the pull request when you have moment", target)).toBeGreaterThanOrEqual(REPEAT_PASS_SIMILARITY);
    expect(repeatSimilarity("I fixed the bug yesterday", target)).toBeLessThan(0.5);
  });

  it("an empty target always matches; an empty answer never does", () => {
    expect(repeatSimilarity("anything", "")).toBe(1);
    expect(repeatSimilarity("", "we need it")).toBe(0);
  });
});

describe("helpers", () => {
  it("median handles odd, even, empty and non-finite input", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(median([NaN, 5])).toBe(5);
  });

  it("word helpers", () => {
    expect(countWords("  a  b\tc\n")).toBe(3);
    expect(countWords("")).toBe(0);
    expect(normalizeWord("Don't!")).toBe("don't");
    expect(isFiller("Um,")).toBe(true);
    expect(isFiller("umbrella")).toBe(false);
    expect(referenceWordCount(["one two three", "one two three four five"])).toBe(4);
    expect(referenceWordCount([])).toBe(0);
  });
});
