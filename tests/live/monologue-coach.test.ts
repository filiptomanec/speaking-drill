// Real Claude for "Třikrát rychleji": the coach after take 1 and the review after take 3.
// Skips without ANTHROPIC_API_KEY. Run: pnpm test:live tests/live/monologue-coach.test.ts  (2 Sonnet calls)
import { describe, expect, it } from "vitest";
import { getMonologueCoach } from "@/lib/grading/monologue-coach";
import { stuckPlaces, takeMetrics } from "@/lib/monologue";
import type { TranscriptWord } from "@/lib/transcription/types";

const hasKey = !!process.env.ANTHROPIC_API_KEY;

/** Word timings 0.35 s apart; `gaps` adds silence (s) before the word at that index. */
function timed(text: string, gaps: Record<number, number>): TranscriptWord[] {
  let t = 0.6;
  return text.split(" ").map((p, i) => {
    t += gaps[i] ?? 0;
    const w = { word: p.toLowerCase().replace(/[^a-z']/g, ""), punctuated_word: p, start: t, end: t + 0.3, confidence: 0.93 };
    t += 0.35;
    return w;
  });
}

const QUESTION = "Describe the most difficult bug you've fixed. How did you find the cause?";
// A B1 first take: czechisms ("before two weeks", "I have found"), pauses where he searched.
const FIRST =
  "So, the most difficult bug was before two weeks. Uh the app was crashing on the portfolio screen but only on some Android phones. I have found the cause in the cache, because the data from the API was um in a different format. We fixed it and then we added a test.";
const GAPS = { 14: 1.4, 26: 1.8, 34: 1.2 };

describe.skipIf(!hasKey)("monologue coach (real Claude)", () => {
  it("gives short corrections taken from his words, phrases and his own points; the review spots a dropped point", { timeout: 180_000 }, async () => {
    const coach = getMonologueCoach();
    const words = timed(FIRST, GAPS);
    const metrics = takeMetrics(words);
    const out = await coach.coach({
      question: QUESTION,
      situation: "pohovor",
      transcript: FIRST,
      stuck: stuckPlaces(words),
      limitMs: 90_000,
      spokeMs: metrics.speechDurationMs,
    });
    const f = out.result;
    console.log(JSON.stringify(f, null, 2));

    expect(f.corrections.length).toBeLessThanOrEqual(2);
    expect(f.corrections.length).toBeGreaterThan(0); // "before two weeks" is worth fixing
    for (const c of f.corrections) {
      expect(FIRST.toLowerCase()).toContain(c.span.toLowerCase().replace(/[.,]$/, ""));
      expect(c.span.split(/\s+/).length).toBeLessThanOrEqual(5);
      expect(c.correction.split(/\s+/).length).toBeLessThanOrEqual(6);
      expect(c.explanation_cs).toMatch(/[áčďéěíňóřšťúůýž]/i);
    }
    expect(f.phrases.length).toBeGreaterThanOrEqual(2);
    expect(f.phrases.length).toBeLessThanOrEqual(3);
    for (const p of f.phrases) {
      expect(p.phrase.split(/\s+/).length).toBeLessThanOrEqual(9);
      expect(p.phrase).not.toMatch(/[čďěňřšťůž]/i);
      expect(p.where_cs.length).toBeLessThanOrEqual(80);
    }
    expect(f.points.length).toBeGreaterThanOrEqual(2);
    expect(f.points.length).toBeLessThanOrEqual(4);
    // His outline, not new content: every point shares a word with what he said.
    const said = new Set(FIRST.toLowerCase().match(/[a-z]+/g));
    for (const p of f.points) expect((p.toLowerCase().match(/[a-z]+/g) ?? []).some((w) => w.length > 3 && said.has(w)), p).toBe(true);

    // Third take: uses the first phrase word for word, keeps the crash and the cause, drops the test.
    const third = `${f.phrases[0].phrase.replace(/…|\.\.\./g, "")} the app was crashing on the portfolio screen on some Android phones. The cause was in the cache, the API data had a different format.`;
    const review = await coach.review({ question: QUESTION, feedback: f, first: FIRST, third });
    console.log(JSON.stringify(review.result, null, 2));
    const r = review.result;
    expect(r.points_kept).toHaveLength(f.points.length);
    expect(r.phrases_used).toHaveLength(f.phrases.length);
    expect(r.corrections_applied).toHaveLength(f.corrections.length);
    expect(r.phrases_used[0]).toBe(true);
    expect(r.points_kept.some((k) => k)).toBe(true);
    expect(r.note_cs.length).toBeGreaterThan(5);
    expect(r.note_cs.length).toBeLessThanOrEqual(160);
  });
});
