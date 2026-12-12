import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as grade } from "@/app/api/attempts/[id]/grade/route";
import { POST as attempts } from "@/app/api/attempts/route";
import { DAILY_GRADE_LIMIT, MAX_RESPONSE_CHARS, ON_TIME } from "@/lib/config";
import type { TranscriptWord } from "@/lib/transcription/types";
import { attempt, call, db, fastTyping, items, LONG_ANSWER, newSession, progress, schema, slowTyping } from "./helpers";

const words = (text: string, firstAt = 0.6): TranscriptWord[] =>
  text.split(" ").map((w, i) => ({ word: w.toLowerCase(), start: firstAt + i * 0.3, end: firstAt + i * 0.3 + 0.25, confidence: 0.95 }));

beforeEach(async () => {
  await db.delete(schema.sessions);
  await db.delete(schema.itemProgress);
});

describe("POST /api/attempts – text", () => {
  it("stores the answer with typing metrics, grades it and reports a new item", async () => {
    const s = await newSession("translation", "text");
    const [item] = await items("translation");
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: LONG_ANSWER, typing: fastTyping } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ passed: true, onTime: true, isNewItem: true, gradingError: null });
    const row = await attempt(r.json.attemptId as string);
    expect(row).toMatchObject({
      input_mode: "text",
      is_new_item: true,
      response_text: LONG_ANSWER,
      first_word_latency_ms: fastTyping.firstKeyMs,
      total_time_ms: fastTyping.totalMs,
      passed: true,
      on_time: true,
      meaning: "full",
      grader_model: "fake",
      grader_prompt_version: "fake",
    });
    expect(row.grade?.errors.length).toBe(2);
    expect(row.grader_raw).toEqual({ fake: true });
    expect(row.typing).toEqual(fastTyping);
    // passed and on time → mastered, not in the review queue
    expect((await progress(item.id))?.due_at).toBeNull();
  });

  it("a second attempt on the same item is not a new item", async () => {
    const s = await newSession();
    const [, item] = await items("translation");
    const body = { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: LONG_ANSWER, typing: fastTyping };
    expect((await call(attempts, { body })).json.isNewItem).toBe(true);
    expect((await call(attempts, { body })).json.isNewItem).toBe(false);
  });

  it("slow but correct is passed, not on time, and goes back into the queue", async () => {
    const s = await newSession();
    const [, , item] = await items("translation");
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: LONG_ANSWER, typing: slowTyping } });
    expect(r.json).toMatchObject({ passed: true, onTime: false });
    expect((await progress(item.id))?.due_at).toBeInstanceOf(Date);
  });

  it("speed only counts for passed answers: a failed fast answer is never on time", async () => {
    const s = await newSession();
    const [, , , item] = await items("translation");
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: "no idea", typing: fastTyping } });
    expect(r.json).toMatchObject({ passed: false, onTime: false });
    expect((await attempt(r.json.attemptId as string)).on_time).toBe(false);
    expect((await progress(item.id))?.due_at).toBeInstanceOf(Date);
  });

  it("rejects an over-long answer and an unknown input mode before anything is stored (regression: no limit)", async () => {
    const s = await newSession();
    const [item] = await items("translation");
    const before = (await db.select().from(schema.attempts)).length;
    const long = await call(attempts, {
      body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: "a".repeat(MAX_RESPONSE_CHARS + 1), typing: fastTyping },
    });
    expect(long.status).toBe(400);
    expect(long.json.error).toMatch(/příliš dlouhá/);
    const mode = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "fax", responseText: LONG_ANSWER, typing: fastTyping } });
    expect(mode.status).toBe(400);
    expect((await db.select().from(schema.attempts)).length).toBe(before);
    const ok = await call(attempts, {
      body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: "a ".repeat(MAX_RESPONSE_CHARS / 2), typing: fastTyping },
    });
    expect(ok.status).toBe(200);
  });

  it("400 without typing data, 404 for an unknown item", async () => {
    const s = await newSession();
    const [item] = await items();
    expect((await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: "x" } })).status).toBe(400);
    expect((await call(attempts, { body: { sessionId: s.id, itemId: "00000000-0000-4000-8000-000000000000", inputMode: "text", responseText: "x", typing: fastTyping } })).status).toBe(404);
    expect((await call(attempts, { body: {} })).status).toBe(400);
  });
});

describe("POST /api/attempts – voice", () => {
  it("computes latency from the recording offset and the first word", async () => {
    const s = await newSession("quick_answer", "voice");
    const [item] = await items("quick_answer");
    const w = words("I usually start with the failing test and then fix the code", 0.9);
    const r = await call(attempts, {
      body: { sessionId: s.id, itemId: item.id, inputMode: "voice", responseText: w.map((x) => x.word).join(" "), words: w, recordingOffsetMs: 400 },
    });
    expect(r.status).toBe(200);
    expect(r.json.metrics).toMatchObject({ firstWordLatencyMs: 1300, fillerCount: 0, pauseCount: 0 });
    expect(r.json.onTime).toBe(1300 <= ON_TIME.quickAnswerVoiceFirstWordMs);
    const row = await attempt(r.json.attemptId as string);
    expect(row.first_word_latency_ms).toBe(1300);
    expect(row.recording_offset_ms).toBe(400);
    expect(row.transcript_words).toHaveLength(w.length);
    expect(row.words_per_minute).toBeGreaterThan(0);
  });

  it("a retried try keeps raw metrics but never counts for speed or as a new item", async () => {
    const s = await newSession("quick_answer", "voice");
    const [, item] = await items("quick_answer");
    const w = words(LONG_ANSWER, 0.2);
    const r = await call(attempts, {
      body: { sessionId: s.id, itemId: item.id, inputMode: "voice", responseText: LONG_ANSWER, words: w, recordingOffsetMs: 100, retried: true },
    });
    expect(r.json).toMatchObject({ passed: true, onTime: null, isNewItem: false });
    const row = await attempt(r.json.attemptId as string);
    expect(row).toMatchObject({ first_word_latency_ms: null, words_per_minute: null, ms_per_reference_word: null, total_time_ms: null, on_time: null, is_new_item: false });
    expect(row.metrics).toMatchObject({ firstWordLatencyMs: 300, retried: true });
  });
});

describe("grading failures and limits", () => {
  it("a failed grading is stored and can be retried via /grade", async () => {
    const s = await newSession();
    const [item] = await items("translation");
    const text = `${LONG_ANSWER} [fail-once]`;
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: text, typing: fastTyping } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ passed: null, grade: null });
    expect(r.json.gradingError).toMatch(/forced failure/);
    expect((await attempt(r.json.attemptId as string)).grading_error).toMatch(/forced failure/);

    const g = await call(grade, { params: { id: r.json.attemptId as string } });
    expect(g.status).toBe(200);
    expect(g.json).toMatchObject({ passed: true, onTime: true, gradingError: null });
    const row = await attempt(r.json.attemptId as string);
    expect(row).toMatchObject({ passed: true, grading_error: null, grader_model: "fake" });
  });

  it("/grade refuses an attempt that is already graded (regression: a second paid grading)", async () => {
    const s = await newSession();
    const [, item] = await items("translation");
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: LONG_ANSWER, typing: fastTyping } });
    expect(r.json.grade).toBeTruthy();
    const g = await call(grade, { params: { id: r.json.attemptId as string } });
    expect(g.status).toBe(409);
    expect(g.json.error).toBe("Pokus už je ohodnocený.");
  });

  it("/grade 404 for an unknown attempt", async () => {
    expect((await call(grade, { params: { id: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
  });

  it(`429 after ${DAILY_GRADE_LIMIT} gradings today`, async () => {
    const s = await newSession();
    const [item] = await items("translation");
    await db.insert(schema.attempts).values(
      Array.from({ length: DAILY_GRADE_LIMIT }, () => ({
        session_id: s.id,
        item_id: item.id,
        mode: "translation" as const,
        input_mode: "text" as const,
        is_new_item: false,
        grader_model: "fake",
      })),
    );
    const r = await call(attempts, { body: { sessionId: s.id, itemId: item.id, inputMode: "text", responseText: LONG_ANSWER, typing: fastTyping } });
    expect(r.status).toBe(429);
    expect(r.json.error).toMatch(/Denní limit/);
    await db.delete(schema.attempts).where(eq(schema.attempts.session_id, s.id));
  });
});
