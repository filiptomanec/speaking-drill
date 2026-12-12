import { vi } from "vitest";

// Server components read the cookie through next/headers; give them the owner's session.
vi.mock("next/headers", async () => {
  const { createSessionToken, SESSION_COOKIE } = await import("@/lib/session");
  return {
    cookies: async () => {
      const value = await createSessionToken();
      return { get: (name: string) => (name === SESSION_COOKIE ? { name, value } : undefined) };
    },
  };
});
vi.mock("next/cache", () => ({ io: async () => {} }));

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as dispute } from "@/app/api/attempts/[id]/dispute/route";
import { POST as exclude } from "@/app/api/attempts/[id]/exclude/route";
import { POST as repeat } from "@/app/api/attempts/[id]/repeat/route";
import { POST as attempts } from "@/app/api/attempts/route";
import { POST as finish } from "@/app/api/sessions/[id]/finish/route";
import { loadHomeData, loadStatAttempts } from "@/lib/server/stats-data";
import { topErrors, weeklyStats } from "@/lib/stats";
import { attempt, call, db, fastTyping, items, LONG_ANSWER, newSession, progress, schema, slowTyping } from "./helpers";

async function submit(sessionId: string, itemId: string, responseText = LONG_ANSWER, typing = fastTyping) {
  const r = await call(attempts, { body: { sessionId, itemId, inputMode: "text", responseText, typing } });
  expect(r.status).toBe(200);
  return r.json.attemptId as string;
}

describe("Nesouhlasím (dispute)", () => {
  it("stores the original grade and makes the second opinion the verdict everywhere", async () => {
    const s = await newSession();
    const [item] = await items("translation");
    const id = await submit(s.id, item.id, "no idea"); // ≤ 3 words → partial → not passed
    const before = await attempt(id);
    expect(before.passed).toBe(false);

    const r = await call(dispute, { params: { id } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ passed: true, model: "fake-dispute" });

    const [d] = await db.select().from(schema.disputes);
    expect(d).toMatchObject({ attempt_id: id, original_passed: false, second_passed: true, second_model: "fake-dispute" });
    expect(d.original_grade).toEqual(before.grade);

    const after = await attempt(id);
    expect(after).toMatchObject({ disputed: true, passed: true, meaning: "full" });
    expect(after.grade).toEqual(d.second_grade);
    // Error stats now follow the second opinion.
    const stats = await loadStatAttempts(1);
    expect(topErrors(stats, new Date(0)).errors).toEqual([]);
  });

  it("one second opinion per attempt, and only of a graded one (regression: each repeat was another paid call)", async () => {
    const s = await newSession();
    const [, , , , , , , , , item] = await items("translation");
    const id = await submit(s.id, item.id, "no idea");
    expect((await call(dispute, { params: { id } })).status).toBe(200);
    const again = await call(dispute, { params: { id } });
    expect(again.status).toBe(409);
    expect(again.json.error).toBe("Druhý názor už byl vyžádaný.");
    expect((await db.select().from(schema.disputes).where(eq(schema.disputes.attempt_id, id))).length).toBe(1);

    const failed = await submit(s.id, item.id, `${LONG_ANSWER} [fail]`);
    expect((await call(dispute, { params: { id: failed } })).status).toBe(409);
  });

  it("an upheld fast answer becomes on time; the item leaves the queue", async () => {
    const s = await newSession();
    const [, item] = await items("translation");
    const id = await submit(s.id, item.id, "no idea", fastTyping);
    expect((await progress(item.id))?.due_at).toBeInstanceOf(Date);
    const r = await call(dispute, { params: { id } });
    expect(r.json.onTime).toBe(true);
    expect((await progress(item.id))?.due_at).toBeNull();
  });
});

describe("Tohle jsem neřekl (exclude)", () => {
  it("drops the attempt from stats and from the review queue", async () => {
    const s = await newSession();
    const [, , item] = await items("translation");
    const id = await submit(s.id, item.id, LONG_ANSWER, slowTyping);
    expect(await progress(item.id)).not.toBeNull();
    const before = weeklyStats(await loadStatAttempts(1), "text", 1)[0].newN;

    const r = await call(exclude, { params: { id } });
    expect(r.status).toBe(200);
    expect((await attempt(id)).excluded).toBe(true);
    expect(await progress(item.id)).toBeNull();
    expect(weeklyStats(await loadStatAttempts(1), "text", 1)[0].newN).toBe(before - 1);
  });

  it("404 for an unknown attempt", async () => {
    expect((await call(exclude, { params: { id: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
  });
});

describe("Řekni to znovu (repeat)", () => {
  it("checks the repeat by transcript match and stores it", async () => {
    const s = await newSession();
    const [, , , item] = await items("translation");
    const id = await submit(s.id, item.id);
    const ok = await call(repeat, { params: { id }, body: { text: "um we won't make it by friday", target: "We will not make it by Friday." } });
    expect(ok.json).toMatchObject({ passed: true, similarity: 1 });
    expect(await attempt(id)).toMatchObject({ repeat_passed: true, repeat_similarity: 1, repeat_text: "um we won't make it by friday" });
    const bad = await call(repeat, { params: { id }, body: { text: "I like turtles", target: "We will not make it by Friday." } });
    expect(bad.json.passed).toBe(false);
    expect((await call(repeat, { params: { id }, body: { text: 1 } })).status).toBe(400);
  });

  it("404 for an unknown attempt (regression: answered 200 and stored nothing)", async () => {
    const r = await call(repeat, {
      params: { id: "00000000-0000-4000-8000-000000000000" },
      body: { text: "we will not make it", target: "We will not make it." },
    });
    expect(r.status).toBe(404);
  });
});

describe("POST /api/sessions/[id]/finish", () => {
  it("summarises the session: counts, medians of passed answers, items to review", async () => {
    const s = await newSession();
    const list = await items("translation");
    await submit(s.id, list[4].id, LONG_ANSWER, fastTyping); // passed, on time
    await submit(s.id, list[5].id, LONG_ANSWER, slowTyping); // passed, slow
    await submit(s.id, list[6].id, "no idea", fastTyping); // failed
    const ex = await submit(s.id, list[7].id, LONG_ANSWER, fastTyping);
    await call(exclude, { params: { id: ex } });

    const r = await call(finish, { params: { id: s.id } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ attempts: 3, excluded: 1, passed: 2, passedOnTime: 1, newItems: 3, newPassedOnTime: 1, latencyN: 2, wpmN: 0 });
    expect(r.json.medianLatencyMs).toBe((fastTyping.firstKeyMs + slowTyping.firstKeyMs) / 2);
    expect((r.json.toReview as unknown as unknown[]).length).toBe(2);
    // One mark per answer in order, for the summary's row of marks.
    expect(r.json.marks).toEqual(["ok", "slow", "fail", "excluded"]);
    const [row] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, s.id));
    expect(row.ended_at).toBeInstanceOf(Date);
    expect(row.summary).toMatchObject({ attempts: 3 });
  });

  it("speed medians use new items only: a review of a seen item does not count (regression)", async () => {
    const s = await newSession();
    const list = await items("translation");
    // list[4] was answered in the session above, so this is a review; fast on purpose.
    await submit(s.id, list[4].id, LONG_ANSWER, { ...fastTyping, firstKeyMs: 100 });
    await submit(s.id, list[8].id, LONG_ANSWER, fastTyping); // new item
    const r = await call(finish, { params: { id: s.id } });
    expect(r.json).toMatchObject({ attempts: 2, newItems: 1, latencyN: 1, medianLatencyMs: fastTyping.firstKeyMs });
    // Compared with the previous finished session of the same kind (the one above).
    expect(r.json.previous).toEqual({ medianLatencyMs: (fastTyping.firstKeyMs + slowTyping.firstKeyMs) / 2, medianWpm: null, medianMsPerRefWord: expect.any(Number) });
    const [row] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, s.id));
    expect(row.summary).not.toHaveProperty("previous");
  });

  it("the home page sees the finished session and the review queue", async () => {
    const home = await loadHomeData();
    expect(home.itemCount).toBe(20);
    expect(home.lastSession?.summary).toMatchObject({ attempts: 2 });
    expect(home.dueByMode.translation).toBeGreaterThan(0);
  });
});
