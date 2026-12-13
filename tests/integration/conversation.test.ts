import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as finishRoute } from "@/app/api/conversations/[id]/finish/route";
import { POST as turnsRoute } from "@/app/api/conversations/[id]/turns/route";
import { POST as startRoute } from "@/app/api/conversations/route";
import { DAILY_GRADE_LIMIT } from "@/lib/config";
import { MAX_TURNS, MIN_TURNS } from "@/lib/conversation";
import { SCENARIOS } from "@/lib/conversation-scenarios";
import type { TranscriptWord } from "@/lib/transcription/types";
import { call, db, schema } from "./helpers";

const words = (text: string, first = 0.8, step = 0.3): TranscriptWord[] =>
  text.split(" ").map((w, i) => ({ word: w.toLowerCase(), punctuated_word: w, start: first + i * step, end: first + i * step + 0.25, confidence: 0.95 }));

const ANSWER = "I work as a team lead in a mobile banking app and I mostly do React Native";

type Start = { conversationId: string; scenario: { id: string; topic: string; title_cs: string }; question: string; turn: number };

async function start(topic = "interview") {
  const r = await call(startRoute, { body: { topic } });
  expect(r.status).toBe(200);
  return r.json as unknown as Start;
}

const turn = (id: string, body: Record<string, unknown>) => call(turnsRoute, { body, params: { id } });
const finish = (id: string) => call(finishRoute, { params: { id } });
const answer = (id: string, n: number, text = ANSWER, offset: number | null = 200) => turn(id, { turn: n, text, words: words(text), recordingOffsetMs: offset });

beforeEach(async () => {
  await db.delete(schema.conversations);
  await db.delete(schema.sessions);
});

describe("POST /api/conversations", () => {
  it.each([[{}], [{ topic: "chat" }]])("rejects %o", async (body) => {
    expect((await call(startRoute, { body })).status).toBe(400);
  });

  it("needs the owner's cookie", async () => {
    expect((await call(startRoute, { body: { topic: "mix" }, cookie: null })).status).toBe(401);
  });

  it("starts with the scenario's fixed opening and keeps the goals on the server", async () => {
    const s = await start("team");
    const sc = SCENARIOS.find((x) => x.id === s.scenario.id)!;
    expect(sc.topic).toBe("team");
    expect(s).toMatchObject({ question: sc.opening, turn: 1 });
    expect(s.scenario).not.toHaveProperty("goals");
    const rows = await db.select().from(schema.conversationTurns).where(eq(schema.conversationTurns.conversation_id, s.conversationId));
    expect(rows).toMatchObject([{ n: 1, question: sc.opening, answer_text: null }]);
  });

  it("goes through every scenario of a topic before repeating one", async () => {
    const pool = SCENARIOS.filter((s) => s.topic === "interview");
    const seen = new Set<string>();
    for (let i = 0; i < pool.length; i++) seen.add((await start("interview")).scenario.id);
    expect(seen.size).toBe(pool.length);
  });
});

describe("a whole conversation", () => {
  it("asks follow-ups, ends at the limit, evaluates and keeps the numbers", async () => {
    const { conversationId: id } = await start();
    for (let n = 1; n < MAX_TURNS; n++) {
      const r = await answer(id, n);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ turn: n, done: false, message: expect.stringContaining(`${n + 1}`) });
      // Reaction: 200 ms between the question and the recording + the first word at 0.8 s.
      expect(r.json.metrics).toMatchObject({ reactionMs: 1000, wordCount: 17 });
    }
    const last = await answer(id, MAX_TURNS);
    expect(last.json).toMatchObject({ done: true });

    const f = await finish(id);
    expect(f.status).toBe(200);
    expect(f.json.summary).toMatchObject({ turns: MAX_TURNS, medianReactionMs: 1000 });
    expect(f.json.evaluation).toMatchObject({ answers: expect.any(Array), goals_covered: expect.any(Array) });
    expect((f.json.turns as unknown as unknown[]).length).toBe(MAX_TURNS);
    expect((f.json.goals as unknown as string[])[0]).toMatch(/[áčěířšůýž]/);
    expect(f.json.history).toEqual([]);

    const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
    expect(conv.finished_at).not.toBeNull();
    expect(conv.evaluated_at).not.toBeNull();
    expect((await answer(id, MAX_TURNS)).status).toBe(409);

    // The next conversation compares with this one.
    const { conversationId: next } = await start();
    await answer(next, 1);
    const f2 = await finish(next);
    expect(f2.json.history).toMatchObject([{ turns: MAX_TURNS, medianReactionMs: 1000 }]);
  });

  it("lets the AI close after the minimum, not before", async () => {
    const { conversationId: id } = await start();
    for (let n = 1; n < MIN_TURNS; n++) {
      const r = await answer(id, n, `${ANSWER} [end]`);
      expect(r.json.done).toBe(false);
    }
    const r = await answer(id, MIN_TURNS, `${ANSWER} [end]`);
    expect(r.json.done).toBe(true);
  });

  it("answers only the latest question; resending it after an AI failure asks again", async () => {
    const { conversationId: id } = await start();
    expect((await answer(id, 2)).status).toBe(409);
    const failed = await answer(id, 1, `${ANSWER} [fail]`);
    expect(failed.status).toBe(502);
    const [t1] = await db.select().from(schema.conversationTurns).where(eq(schema.conversationTurns.conversation_id, id));
    expect(t1).toMatchObject({ answer_text: `${ANSWER} [fail]`, ai_model: "failed" });
    const ok = await answer(id, 1);
    expect(ok.status).toBe(200);
    expect((await answer(id, 1)).status).toBe(409); // question 2 is the latest now
  });

  it("can end early; with no answer there is nothing to evaluate", async () => {
    const { conversationId: empty } = await start();
    const f0 = await finish(empty);
    expect(f0.json).toMatchObject({ evaluation: null, summary: { turns: 0 } });

    const { conversationId: id } = await start();
    await answer(id, 1, "Yes I do", null);
    const f = await finish(id);
    expect(f.json.summary).toMatchObject({ turns: 1, medianReactionMs: null });
    expect((f.json.evaluation as unknown as { answers: { answered: string }[] }).answers).toEqual([{ answered: "partly", note_cs: expect.any(String) }]);
    // History leaves out conversations with no answers.
    const { conversationId: third } = await start();
    await answer(third, 1);
    expect((await finish(third)).json.history).toHaveLength(1);
  });

  it("keeps the numbers when the evaluation fails, and retries it on the next finish", async () => {
    const { conversationId: id } = await start();
    await answer(id, 1, `[fail-eval] ${ANSWER}`);
    const f = await finish(id);
    expect(f.json).toMatchObject({ evaluation: null, evaluationError: expect.stringMatching(/forced/), summary: { turns: 1 } });
    const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
    expect(conv.evaluated_at).not.toBeNull(); // counted
  });

  it.each([
    [{ turn: 0, text: "x" }],
    [{ turn: 1, text: "  " }],
    [{ turn: 1, text: "ok", words: [{ word: 1 }] }],
  ])("rejects %o", async (body) => {
    const { conversationId: id } = await start();
    expect((await turn(id, body)).status).toBe(400);
  });

  it("404 for an unknown or malformed id", async () => {
    expect((await answer("00000000-0000-4000-8000-000000000000", 1)).status).toBe(404);
    expect((await finish("nope")).status).toBe(404);
  });

  it("counts its AI calls in the daily grading cap and stops at it", async () => {
    const { conversationId: earlier } = await start();
    await answer(earlier, 1); // one counted call
    await finish(earlier); // and one more
    const [s] = await db.insert(schema.sessions).values({ mode: "translation", input_mode: "text", planned_minutes: 5 }).returning();
    const [item] = await db.select().from(schema.items).limit(1);
    await db.insert(schema.attempts).values(
      Array.from({ length: DAILY_GRADE_LIMIT - 2 }, () => ({
        session_id: s.id,
        item_id: item.id,
        mode: "translation" as const,
        input_mode: "text" as const,
        is_new_item: false,
        grader_model: "fake",
      })),
    );
    const { conversationId: id } = await start();
    const r = await answer(id, 1);
    expect(r.status).toBe(429);
    expect(String(r.json.error)).toMatch(/limit/i);
    // The answer is kept; the evaluation is skipped with the same reason.
    const f = await finish(id);
    expect(f.json).toMatchObject({ evaluation: null, evaluationError: expect.stringMatching(/limit/i), summary: { turns: 1 } });
  });
});
