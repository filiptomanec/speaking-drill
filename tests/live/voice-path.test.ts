// Voice path end to end with real services: Deepgram transcript → speech metrics → Claude grade.
// Skips without DEEPGRAM_API_KEY / ANTHROPIC_API_KEY. The WAVs are macOS `say` speech:
//   answer-grammar.wav: "[1.2 s silence] Yesterday I go to the office and the backend team don't deliver the API.
//                        We won't make it until Friday if backend don't send it until Wednesday."
//   answer-pauses.wav:  "[0.8 s] Um, [1 s] I think we should, uh, [0.9 s] move it to the next release, because it's quite risky."
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MODELS, PAUSE_THRESHOLD_MS } from "@/lib/config";
import { ClaudeGrader, computePassed } from "@/lib/grading/grade";
import { isFiller, speechMetrics } from "@/lib/metrics";
import { DeepgramTranscriber } from "@/lib/transcription/deepgram";
import { seedItem } from "./seed-items";

const hasKeys = !!process.env.DEEPGRAM_API_KEY && !!process.env.ANTHROPIC_API_KEY;
const wav = (name: string) => {
  const b = readFileSync(`tests/fixtures/${name}`);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe.skipIf(!hasKeys)("voice path (real Deepgram + Claude)", () => {
  const dg = () => new DeepgramTranscriber(process.env.DEEPGRAM_API_KEY!);

  it("keeps grammar mistakes in the transcript (the grader must see them)", { timeout: 60_000 }, async () => {
    const started = Date.now();
    const out = await dg().transcribe(wav("answer-grammar.wav"), "audio/wav");
    const ms = Date.now() - started;
    console.log(`grammar clip (${ms} ms): ${out.text}`);
    const t = out.text.toLowerCase();
    // Deepgram must not "fix" the learner's English.
    expect(t).toMatch(/\bi go to\b/);
    expect(t).toMatch(/\bdon't deliver\b/);
    expect(t).toMatch(/until friday/);
    // The 1.2 s lead-in shows up as the first word's start.
    expect(out.words[0].start).toBeGreaterThan(0.9);
    expect(out.words[0].start).toBeLessThan(1.8);
    for (let i = 1; i < out.words.length; i++) expect(out.words[i].start).toBeGreaterThanOrEqual(out.words[i - 1].start);
  });

  it("measures latency, pauses and fillers, then grades the transcript", { timeout: 120_000 }, async () => {
    const out = await dg().transcribe(wav("answer-pauses.wav"), "audio/wav");
    const item = seedItem(4); // "Radši bych to nechal na příští release, je to dost riskantní."
    const metrics = speechMetrics({
      words: out.words,
      recordingOffsetMs: 2000, // e.g. 2 s between "show prompt" and the mic starting
      referenceWordCount: item.reference_answers[0].split(/\s+/).length,
      mode: item.mode,
    });
    console.log(`pauses clip: ${out.text}`);
    console.log(`fillers: ${out.words.filter((w) => isFiller(w.word)).map((w) => w.word).join(", ")}`);
    console.log("metrics:", JSON.stringify(metrics));

    expect(metrics.fillerCount).toBeGreaterThanOrEqual(1);
    // Both ~0.9 s hesitations count (timestamp gaps ≈ 0.5 s, see PAUSE_THRESHOLD_MS).
    expect(metrics.pauseCount).toBe(2);
    expect(metrics.longestPauseMs).toBeGreaterThanOrEqual(PAUSE_THRESHOLD_MS);
    // First content word comes after the offset, the lead-in and the "um" pause.
    expect(metrics.firstWordLatencyMs!).toBeGreaterThan(2000 + 800);
    expect(metrics.wordsPerMinute!).toBeGreaterThan(80);
    expect(metrics.wordsPerMinute!).toBeLessThan(260);

    const started = Date.now();
    const graded = await new ClaudeGrader(MODELS.grader).grade({ item, responseText: out.text, inputMode: "voice" });
    console.log(`grade (${Date.now() - started} ms): ${graded.grade.meaning}, target: ${graded.grade.target_sentence}`);
    expect(computePassed(graded.grade)).toBe(true);
    // Fillers are not errors in spoken answers.
    expect(graded.grade.errors.some((e) => /\b(um|uh)\b/i.test(e.span))).toBe(false);
  });
});
