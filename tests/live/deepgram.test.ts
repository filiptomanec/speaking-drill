// Real Deepgram transcription of the bundled WAVs. Skips without DEEPGRAM_API_KEY.
// The WAVs are macOS `say` speech (16 kHz mono PCM), e.g.
//   say -v Samantha -o tests/fixtures/answer.wav --data-format=LEI16@16000 "I think we should move…"
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isFiller } from "@/lib/metrics";
import { DeepgramTranscriber } from "@/lib/transcription/deepgram";

const hasKey = !!process.env.DEEPGRAM_API_KEY;
const wav = (name: string) => {
  const b = readFileSync(`tests/fixtures/${name}`);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe.skipIf(!hasKey)("Deepgram (real)", () => {
  const dg = () => new DeepgramTranscriber(process.env.DEEPGRAM_API_KEY!);

  it("transcribes the answer with word timestamps", async () => {
    const out = await dg().transcribe(wav("answer.wav"), "audio/wav");
    expect(out.text.toLowerCase()).toContain("custom hook");
    expect(out.words.length).toBeGreaterThanOrEqual(10);
    for (const w of out.words) {
      expect(w.end).toBeGreaterThan(w.start);
      expect(w.confidence).toBeGreaterThan(0);
    }
    expect(out.words[0].start).toBeLessThan(1.5);
    expect(out.durationSec).toBeGreaterThan(3);
  });

  it("keeps filler words (filler_words=true)", async () => {
    const out = await dg().transcribe(wav("answer-fillers.wav"), "audio/wav");
    console.log("fillers transcript:", out.text);
    expect(out.words.filter((w) => isFiller(w.word)).length).toBeGreaterThanOrEqual(1);
  });
});
