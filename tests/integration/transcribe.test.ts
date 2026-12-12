import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as transcribe } from "@/app/api/transcribe/route";
import { DAILY_TRANSCRIBE_LIMIT, KEYTERMS } from "@/lib/config";
import { DeepgramTranscriber } from "@/lib/transcription/deepgram";
import { FAKE_TRANSCRIPT } from "@/lib/transcription/fake";
import { call, db, schema } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

describe("POST /api/transcribe", () => {
  it("rejects empty and oversized recordings", async () => {
    expect((await call(transcribe, { raw: new Uint8Array(100), headers: { "content-type": "audio/webm" } })).status).toBe(400);
    const big = await call(transcribe, { raw: new Uint8Array(4_000_001), headers: { "content-type": "audio/webm" } });
    expect(big.status).toBe(413);
    expect(big.json.error).toBe("Nahrávka je příliš dlouhá.");
  });

  it("returns the transcript with word timings (fake transcriber in tests)", async () => {
    const r = await call(transcribe, { raw: new Uint8Array(5000), headers: { "content-type": "audio/webm" } });
    expect(r.status).toBe(200);
    expect(r.json.text).toBe(FAKE_TRANSCRIPT);
    expect((r.json.words as unknown as unknown[]).length).toBe(FAKE_TRANSCRIPT.split(" ").length);
  });
});

describe("daily transcription cap (regression: Deepgram had no daily limit)", () => {
  it(`counts every transcription and answers 429 after ${DAILY_TRANSCRIBE_LIMIT} today`, async () => {
    const audio = () => ({ raw: new Uint8Array(5000), headers: { "content-type": "audio/webm" } });
    await db.delete(schema.apiUsage);
    expect((await call(transcribe, audio())).status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    const [row] = await db.select().from(schema.apiUsage);
    expect(row).toMatchObject({ day: today, kind: "transcribe", n: 1 });

    // Yesterday's usage does not count towards today.
    await db.insert(schema.apiUsage).values({ day: "2000-01-01", kind: "transcribe", n: 10_000 });
    await db.update(schema.apiUsage).set({ n: DAILY_TRANSCRIBE_LIMIT - 1 }).where(eq(schema.apiUsage.day, today));
    expect((await call(transcribe, audio())).status).toBe(200);
    const over = await call(transcribe, audio());
    expect(over.status).toBe(429);
    expect(over.json.error).toMatch(/Denní limit přepisů/);
  });

  it("rejected recordings and signed-out calls do not use up the cap", async () => {
    const usage = async () => JSON.stringify(await db.select().from(schema.apiUsage));
    const before = await usage();
    expect((await call(transcribe, { raw: new Uint8Array(100), headers: { "content-type": "audio/webm" } })).status).toBe(400);
    expect((await call(transcribe, { raw: new Uint8Array(5000), cookie: null })).status).toBe(401);
    expect(await usage()).toBe(before);
  });
});

describe("DeepgramTranscriber", () => {
  it("sends Nova-3 with filler words and keyterms, and maps the response", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        metadata: { duration: 2.5 },
        results: {
          channels: [
            {
              alternatives: [
                {
                  transcript: "um we need a hotfix",
                  words: [
                    { word: "um", start: 0.4, end: 0.6, confidence: 0.8, punctuated_word: "Um," },
                    { word: "we", start: 0.9, end: 1.0, confidence: 0.99, punctuated_word: "we", extra: "dropped" },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await new DeepgramTranscriber("dg-test-key").transcribe(new ArrayBuffer(10), "audio/webm");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const params = new URL(url).searchParams;
    expect(params.get("model")).toBe("nova-3");
    expect(params.get("language")).toBe("en");
    expect(params.get("filler_words")).toBe("true");
    expect(params.getAll("keyterm")).toEqual([...KEYTERMS]);
    expect((init.headers as Record<string, string>).Authorization).toBe("Token dg-test-key");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("audio/webm");
    expect(out).toEqual({
      text: "um we need a hotfix",
      words: [
        { word: "um", start: 0.4, end: 0.6, confidence: 0.8, punctuated_word: "Um," },
        { word: "we", start: 0.9, end: 1.0, confidence: 0.99, punctuated_word: "we" },
      ],
      durationSec: 2.5,
      provider: "deepgram/nova-3",
    });
  });

  it("handles an empty result and surfaces API errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ results: { channels: [] } })));
    expect(await new DeepgramTranscriber("k").transcribe(new ArrayBuffer(1), "")).toMatchObject({ text: "", words: [], durationSec: null });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 401 })));
    await expect(new DeepgramTranscriber("k").transcribe(new ArrayBuffer(1), "audio/webm")).rejects.toThrow("Deepgram 401: bad key");
  });
});
