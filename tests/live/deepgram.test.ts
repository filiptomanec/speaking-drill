// Real Deepgram transcription of the bundled WAVs. Skips without DEEPGRAM_API_KEY.
// The WAVs are macOS `say` speech (16 kHz mono PCM), e.g.
//   say -v Samantha -o tests/fixtures/answer.wav --data-format=LEI16@16000 "I think we should move…"
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cueMs } from "@/components/trainer/sounds";
import { isFiller, speechMetrics, tokens } from "@/lib/metrics";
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

  // Worst case for the "speak now" beep: no echo cancellation, the microphone picks it up at full
  // strength at the very start of the recording. It must not become a word or move the timings.
  it("a start beep captured by the microphone changes neither the transcript nor the first word", { timeout: 60_000 }, async () => {
    const beepMs = cueMs("start");
    // Same lead-in (beep length + 300 ms) once silent, once with the beep at full strength.
    const silent = await dg().transcribe(withLead(wav("answer.wav"), beepMs, 300, 0), "audio/wav");
    const beeped = await dg().transcribe(withLead(wav("answer.wav"), beepMs, 300, 0.5), "audio/wav");
    console.log(
      `silent lead: ${silent.text} (first word ${silent.words[0].start} s)\nbeep lead:   ${beeped.text} (first word ${beeped.words[0].start} s)`,
    );
    expect(tokens(beeped.text)).toEqual(tokens(silent.text));
    expect(Math.abs(beeped.words[0].start - silent.words[0].start)).toBeLessThan(0.15);
    // Latency as the app computes it: the beep is left out of the offset (anchor moved past it).
    const a = speechMetrics({ words: silent.words, recordingOffsetMs: 400, referenceWordCount: 12, mode: "translation" });
    const b = speechMetrics({ words: beeped.words, recordingOffsetMs: 400, referenceWordCount: 12, mode: "translation" });
    expect(Math.abs(b.firstWordLatencyMs! - a.firstWordLatencyMs!)).toBeLessThan(150);
    expect(b.pauseCount).toBe(a.pauseCount);
    expect(b.fillerCount).toBe(a.fillerCount);
  });

  it("keeps filler words (filler_words=true)", async () => {
    const out = await dg().transcribe(wav("answer-fillers.wav"), "audio/wav");
    console.log("fillers transcript:", out.text);
    expect(out.words.filter((w) => isFiller(w.word)).length).toBeGreaterThanOrEqual(1);
  });
});

/** 16-bit mono PCM WAV with an 880 Hz beep (like the "start" cue; amplitude 0 = silence) and a gap put in front. */
function withLead(src: ArrayBuffer, beepMs: number, gapMs: number, amplitude: number): ArrayBuffer {
  const view = new DataView(src);
  // Walk the chunks (macOS `say` puts JUNK before "fmt " and FLLR before "data").
  let off = 12;
  let rate = 0;
  while (off < view.byteLength) {
    const id = view.getUint32(off, false);
    const size = view.getUint32(off + 4, true);
    if (id === 0x666d7420 /* "fmt " */) rate = view.getUint32(off + 12, true);
    if (id === 0x64617461 /* "data" */) break;
    off += 8 + size + (size & 1);
  }
  if (!rate || off >= view.byteLength) throw new Error("not a PCM WAV");
  const dataStart = off + 8;
  const dataLen = view.getUint32(off + 4, true);
  const lead = Math.round(((beepMs + gapMs) / 1000) * rate);
  const beepN = Math.round((beepMs / 1000) * rate);
  const out = new ArrayBuffer(dataStart + (lead + dataLen / 2) * 2);
  new Uint8Array(out).set(new Uint8Array(src, 0, dataStart));
  const o = new DataView(out);
  o.setUint32(4, out.byteLength - 8, true);
  o.setUint32(off + 4, (lead + dataLen / 2) * 2, true);
  for (let i = 0; i < beepN; i++) {
    const env = Math.min(1, i / (rate * 0.008), (beepN - i) / (rate * 0.02));
    o.setInt16(dataStart + i * 2, Math.round(Math.sin((2 * Math.PI * 880 * i) / rate) * amplitude * 32767 * env), true);
  }
  new Uint8Array(out).set(new Uint8Array(src, dataStart, dataLen), dataStart + lead * 2);
  return out;
}
