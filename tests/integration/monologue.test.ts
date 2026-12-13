import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as takesRoute } from "@/app/api/monologue/[id]/takes/route";
import { POST as startRoute } from "@/app/api/monologue/route";
import { DAILY_GRADE_LIMIT } from "@/lib/config";
import { takeMetrics } from "@/lib/monologue";
import { MONOLOGUE_PROMPTS } from "@/lib/monologue-prompts";
import type { TranscriptWord } from "@/lib/transcription/types";
import { call, db, schema } from "./helpers";

const words = (text: string, step = 0.3): TranscriptWord[] =>
  text.split(" ").map((w, i) => ({ word: w.toLowerCase(), punctuated_word: w, start: 0.5 + i * step, end: 0.5 + i * step + 0.25, confidence: 0.95 }));

const FIRST = "Last year we had a crash on the portfolio screen and I found the cause in the cache";
const THIRD = "The main reason was a crash on the portfolio screen and I found the cause in the cache quickly";

async function start(topic = "interview") {
  const r = await call(startRoute, { body: { topic } });
  expect(r.status).toBe(200);
  return r.json as unknown as { roundId: string; prompt: { id: string; topic: string; prompt: string } };
}

const take = (roundId: string, body: Record<string, unknown>) => call(takesRoute, { body, params: { id: roundId } });

beforeEach(async () => {
  await db.delete(schema.monologueRounds);
  await db.delete(schema.sessions);
});

describe("POST /api/monologue", () => {
  it.each([[{}], [{ topic: "chat" }]])("rejects %o", async (body) => {
    const r = await call(startRoute, { body });
    expect(r.status).toBe(400);
  });

  it("needs the owner's cookie", async () => {
    const r = await call(startRoute, { body: { topic: "mix" }, cookie: null });
    expect(r.status).toBe(401);
  });

  it("starts a round with a prompt of the chosen topic and stores it", async () => {
    const s = await start("team");
    expect(s.prompt.topic).toBe("team");
    const [row] = await db.select().from(schema.monologueRounds).where(eq(schema.monologueRounds.id, s.roundId));
    expect(row).toMatchObject({ prompt_id: s.prompt.id, prompt: s.prompt.prompt, topic: "team", finished_at: null });
  });

  it("never gives the same prompt twice in a row and prefers unused ones", async () => {
    const pool = MONOLOGUE_PROMPTS.filter((p) => p.topic === "interview");
    const seen = new Set<string>();
    for (let i = 0; i < pool.length; i++) seen.add((await start("interview")).prompt.id);
    expect(seen.size).toBe(pool.length);
  });
});

describe("POST /api/monologue/[id]/takes", () => {
  it("runs a whole round: feedback after take 1, phrases after take 2, review and history after take 3", async () => {
    const { roundId } = await start();

    const t1 = await take(roundId, { take: 1, text: FIRST, words: words(FIRST, 0.4) });
    expect(t1.status).toBe(200);
    expect(t1.json.metrics).toMatchObject({ wordCount: 18 });
    const fb = t1.json.feedback as unknown as { phrases: { phrase: string }[]; points: string[]; corrections: unknown[] };
    expect(fb.phrases).toHaveLength(2);
    expect(fb.points.length).toBeGreaterThan(0);

    const t2 = await take(roundId, { take: 2, text: THIRD, words: words(THIRD, 0.35) });
    expect(t2.status).toBe(200);
    expect(t2.json.phrasesUsed).toEqual([true, false]);
    expect(t2.json.review).toBeUndefined();

    const t3 = await take(roundId, { take: 3, text: THIRD, words: words(THIRD, 0.3), autoStopped: true });
    expect(t3.status).toBe(200);
    expect(t3.json.review).toMatchObject({ note_cs: expect.any(String), points_kept: fb.points.map(() => true) });
    expect((t3.json.takes as unknown as unknown[]).length).toBe(3);
    expect(t3.json.history).toEqual([]); // the first finished round

    const [round] = await db.select().from(schema.monologueRounds).where(eq(schema.monologueRounds.id, roundId));
    expect(round.finished_at).not.toBeNull();
    expect(round.feedback).toEqual(fb);
    expect(round.ai_model).toBe("fake");
    const rows = await db.select().from(schema.monologueTakes).where(eq(schema.monologueTakes.round_id, roundId));
    expect(rows.map((r) => [r.take, r.limit_ms, r.ai_model]).sort()).toEqual([
      [1, 90000, "fake"],
      [2, 60000, null],
      [3, 45000, "fake"],
    ]);
    expect(rows.find((r) => r.take === 3)?.auto_stopped).toBe(true);
    // Faster each take (the words come closer together).
    const wpm = rows.sort((a, b) => a.take - b.take).map((r) => r.words_per_minute ?? 0);
    expect(wpm[0]).toBeLessThan(wpm[2]);

    // The next round compares its first take with this one.
    const next = await start();
    await take(next.roundId, { take: 1, text: FIRST, words: words(FIRST) });
    await take(next.roundId, { take: 2, text: FIRST, words: words(FIRST) });
    const n3 = await take(next.roundId, { take: 3, text: FIRST, words: words(FIRST) });
    expect(n3.json.history).toEqual([{ startedAt: expect.any(String), firstWpm: wpm[0], firstMidPausesPer100: expect.anything() }]);
  });

  it("takes them in order, and a take sent again replaces the old one", async () => {
    const { roundId } = await start();
    expect((await take(roundId, { take: 2, text: FIRST, words: words(FIRST) })).status).toBe(409);
    await take(roundId, { take: 1, text: "first try here we go now", words: words("first try here we go now") });
    const again = await take(roundId, { take: 1, text: FIRST, words: words(FIRST) });
    expect(again.status).toBe(200);
    const rows = await db.select().from(schema.monologueTakes).where(eq(schema.monologueTakes.round_id, roundId));
    expect(rows).toHaveLength(1);
    expect(rows[0].response_text).toBe(FIRST);
  });

  it.each([
    [{ take: 0, text: "hi", words: [] }, 400],
    [{ take: 4, text: "hi", words: [] }, 400],
    [{ take: 1, text: "   ", words: [] }, 400],
    [{ take: 1, text: "hi", words: [{ word: 1 }] }, 400],
    [{ take: 1, text: "x".repeat(3001), words: [] }, 400],
  ])("rejects %o", async (body, status) => {
    const { roundId } = await start();
    expect((await take(roundId, body)).status).toBe(status);
  });

  it("404 for an unknown round", async () => {
    expect((await take("00000000-0000-4000-8000-000000000000", { take: 1, text: FIRST, words: words(FIRST) })).status).toBe(404);
    expect((await take("nope", { take: 1, text: FIRST, words: words(FIRST) })).status).toBe(404);
  });

  it("goes on without feedback when the AI fails, and the failed call still counts", async () => {
    const { roundId } = await start();
    const t1 = await take(roundId, { take: 1, text: `${FIRST} [fail]`, words: words(FIRST) });
    expect(t1.status).toBe(200);
    expect(t1.json.feedback).toBeNull();
    expect(t1.json.feedbackError).toMatch(/forced failure/);
    const [row] = await db.select().from(schema.monologueTakes).where(eq(schema.monologueTakes.round_id, roundId));
    expect(row.ai_model).toBe("failed");
    await take(roundId, { take: 2, text: FIRST, words: words(FIRST) });
    const t3 = await take(roundId, { take: 3, text: FIRST, words: words(FIRST) });
    expect(t3.status).toBe(200);
    expect(t3.json.review).toBeNull(); // nothing to review against
    expect(t3.json.phrasesUsed).toEqual([]);
  });

  it("counts its AI calls in the daily grading cap and skips the AI part once it is reached", async () => {
    // Graded sentences and earlier coach calls together fill today's cap.
    const { roundId: earlier } = await start();
    await db.insert(schema.monologueTakes).values({ round_id: earlier, take: 1, limit_ms: 90000, metrics: takeMetricsStub, ai_model: "fake" });
    const [s] = await db.insert(schema.sessions).values({ mode: "translation", input_mode: "text", planned_minutes: 5 }).returning();
    const [item] = await db.select().from(schema.items).limit(1);
    await db.insert(schema.attempts).values(
      Array.from({ length: DAILY_GRADE_LIMIT - 1 }, () => ({
        session_id: s.id,
        item_id: item.id,
        mode: "translation" as const,
        input_mode: "text" as const,
        is_new_item: false,
        grader_model: "fake",
      })),
    );
    const { roundId } = await start();
    const t1 = await take(roundId, { take: 1, text: FIRST, words: words(FIRST) });
    expect(t1.status).toBe(200);
    expect(t1.json.feedback).toBeNull();
    expect(t1.json.feedbackError).toMatch(/limit/i);
    const rows = await db.select().from(schema.monologueTakes).where(eq(schema.monologueTakes.round_id, roundId));
    expect(rows).toHaveLength(1);
    expect(rows[0].ai_model).toBeNull(); // no call was made
  });
});

const takeMetricsStub = takeMetrics([]);
