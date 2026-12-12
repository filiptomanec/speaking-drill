import type { Transcriber, Transcript, TranscriptWord } from "./types";

export const FAKE_TRANSCRIPT = "I think we should um move the data fetching into a custom hook";

/** Fake transcriber for local tests: a fixed sentence with word timings; tiny audio → empty. */
export class FakeTranscriber implements Transcriber {
  async transcribe(audio: ArrayBuffer): Promise<Transcript> {
    if (audio.byteLength < 1000) return { text: "", words: [], durationSec: 0, provider: "fake" };
    const words: TranscriptWord[] = FAKE_TRANSCRIPT.split(" ").map((w, i) => ({
      word: w.toLowerCase(),
      start: 0.8 + i * 0.35,
      end: 0.8 + i * 0.35 + 0.28,
      confidence: 0.99,
      punctuated_word: w,
    }));
    return { text: FAKE_TRANSCRIPT, words, durationSec: 6, provider: "fake" };
  }
}
