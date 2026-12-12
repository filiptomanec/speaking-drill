import "server-only";
import { TTS_VOICE } from "@/lib/config";
import { fakesEnabled } from "@/lib/test-mode";

export type SpokenAudio = { audio: ArrayBuffer; contentType: string };

/** 0.2 s of silence as a WAV (8 kHz, 8-bit mono): what tests get instead of real speech. */
export function silentWav(ms = 200): ArrayBuffer {
  const rate = 8000;
  const samples = Math.round((rate * ms) / 1000);
  const buf = new ArrayBuffer(44 + samples);
  const view = new DataView(buf);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // byte rate
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, samples, true);
  new Uint8Array(buf, 44).fill(128); // 8-bit silence
  return buf;
}

/**
 * Reads a sentence aloud with Deepgram Aura (same account as the transcription). The browser's
 * own speech synthesis is only the fallback: on iPhone it is silent in silent mode and sounds robotic.
 */
export async function synthesize(text: string): Promise<SpokenAudio> {
  if (fakesEnabled()) return { audio: silentWav(), contentType: "audio/wav" };
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) throw new Error("DEEPGRAM_API_KEY is not set");
  const params = new URLSearchParams({ model: TTS_VOICE, encoding: "mp3" });
  const res = await fetch(`https://api.deepgram.com/v1/speak?${params}`, {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Deepgram speak ${res.status}: ${body.slice(0, 300)}`);
  }
  return { audio: await res.arrayBuffer(), contentType: res.headers.get("content-type") ?? "audio/mpeg" };
}
