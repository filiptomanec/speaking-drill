import "server-only";
import { KEYTERMS } from "@/lib/config";
import { fakesEnabled } from "@/lib/test-mode";
import { FakeTranscriber } from "./fake";
import type { Transcriber, Transcript, TranscriptWord } from "./types";

type DeepgramResponse = {
  metadata?: { duration?: number };
  results?: {
    channels?: {
      alternatives?: { transcript?: string; words?: TranscriptWord[] }[];
    }[];
  };
};

export class DeepgramTranscriber implements Transcriber {
  constructor(private apiKey: string) {}

  async transcribe(audio: ArrayBuffer, contentType: string): Promise<Transcript> {
    const params = new URLSearchParams({
      model: "nova-3",
      language: "en",
      filler_words: "true",
      punctuate: "true",
      smart_format: "false",
    });
    for (const term of KEYTERMS) params.append("keyterm", term);

    const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.apiKey}`,
        "Content-Type": contentType || "application/octet-stream",
      },
      body: audio,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Deepgram ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = (await res.json()) as DeepgramResponse;
    const alt = json.results?.channels?.[0]?.alternatives?.[0];
    return {
      text: alt?.transcript ?? "",
      words: (alt?.words ?? []).map((w) => ({
        word: w.word,
        start: w.start,
        end: w.end,
        confidence: w.confidence,
        punctuated_word: w.punctuated_word,
      })),
      durationSec: json.metadata?.duration ?? null,
      provider: "deepgram/nova-3",
    };
  }
}

export function getTranscriber(): Transcriber {
  if (fakesEnabled()) return new FakeTranscriber();
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) throw new Error("DEEPGRAM_API_KEY is not set");
  return new DeepgramTranscriber(key);
}
