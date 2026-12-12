import { describe, expect, it } from "vitest";
import { POST as sessions } from "@/app/api/sessions/route";
import { call, db, items, schema } from "./helpers";

describe("POST /api/sessions", () => {
  it.each([
    [{}, "bad mode"],
    [{ mode: "chat", inputMode: "text", minutes: 5 }, "bad mode"],
    [{ mode: "translation", inputMode: "telepathy", minutes: 5 }, "bad input mode"],
    [{ mode: "translation", inputMode: "text", minutes: 7 }, "bad minutes"],
  ])("rejects %o", async (body, error) => {
    const r = await call(sessions, { body });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe(error);
  });

  it("rejects a body that is not JSON", async () => {
    const r = await call(sessions, { raw: "not json", headers: { "content-type": "application/json" } });
    expect(r.status).toBe(400);
  });

  it("creates a session with items of the chosen mode only", async () => {
    const r = await call(sessions, { body: { mode: "translation", inputMode: "voice", minutes: 5 } });
    expect(r.status).toBe(200);
    const list = r.json.items as unknown as { id: string; mode: string }[];
    expect(list).toHaveLength(9); // 5 min of translation + 3 spares
    expect(list.every((i) => i.mode === "translation")).toBe(true);
    expect(new Set(list.map((i) => i.id)).size).toBe(9);
    const [row] = await db.select().from(schema.sessions);
    expect(row).toMatchObject({ id: r.json.sessionId, mode: "translation", input_mode: "voice", planned_minutes: 5, ended_at: null });
  });

  it("puts unmastered items from earlier sessions into the session", async () => {
    const qa = await items("quick_answer");
    const due = qa.slice(0, 2);
    await db.insert(schema.itemProgress).values(due.map((i, n) => ({ item_id: i.id, times_seen: 1, due_at: new Date(Date.now() - n * 1000) })));
    const r = await call(sessions, { body: { mode: "quick_answer", inputMode: "text", minutes: 5 } });
    const ids = (r.json.items as unknown as { id: string }[]).map((i) => i.id);
    expect(r.json.dueCount).toBe(2);
    for (const d of due) expect(ids).toContain(d.id);
  });

  it("409 when there is nothing to practise", async () => {
    await db.delete(schema.items);
    const r = await call(sessions, { body: { mode: "translation", inputMode: "text", minutes: 5 } });
    expect(r.status).toBe(409);
  });
});
