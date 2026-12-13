// Smoke test of the deployed app. Run after each deploy: pnpm test:smoke
// The address comes from SMOKE_URL (e.g. in .env.local); without it the test is skipped.
// The login part needs the production password in
// SMOKE_PASSWORD (or APP_PASSWORD in .env.local); it is read from the environment, never stored.
// It answers one item with the real grader and then deletes that session directly in the
// database (DATABASE_URL), so no test attempt stays in the stats.
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

const BASE = (process.env.SMOKE_URL ?? "").replace(/\/$/, "");
const PASSWORD = process.env.SMOKE_PASSWORD ?? process.env.APP_PASSWORD ?? "";
const get = (path: string, init?: RequestInit) => fetch(`${BASE}${path}`, { redirect: "manual", ...init });

describe.skipIf(!BASE)("production, signed out", () => {
  it("pages redirect to /login", async () => {
    for (const path of ["/", "/stats"]) {
      const res = await get(path);
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get("location")!, BASE).pathname).toBe("/login");
    }
    expect((await get("/login")).status).toBe(200);
  });

  it("the API answers 401 without a session", async () => {
    for (const [path, method] of [["/api/sessions", "POST"], ["/api/attempts", "POST"], ["/api/transcribe", "POST"]] as const) {
      expect((await get(path, { method, body: "{}" })).status, path).toBe(401);
    }
  });

  it("serves the manifest and icons", async () => {
    const res = await get("/manifest.webmanifest");
    expect(res.status).toBe(200);
    const m = await res.json();
    expect(m.display).toBe("standalone");
    for (const icon of m.icons as { src: string }[]) expect((await get(icon.src)).status, icon.src).toBe(200);
  });
});

describe.skipIf(!BASE)("production, signed in", () => {
  let cookie = "";
  let sessionId: string | null = null;
  let itemId: string | null = null;

  afterAll(async () => {
    if (!sessionId) return;
    const { db, schema } = await import("@/db");
    const { recomputeProgress } = await import("@/lib/server/db");
    await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId)); // attempts and disputes cascade
    if (itemId) await recomputeProgress(itemId);
    const left = await db.select({ id: schema.attempts.id }).from(schema.attempts).where(eq(schema.attempts.session_id, sessionId));
    expect(left).toEqual([]);
  });

  it("logs in, answers one item with the real grader, cleans up", async (ctx) => {
    if (!PASSWORD) ctx.skip("no SMOKE_PASSWORD / APP_PASSWORD in the environment");
    const login = await get("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
    if (login.status === 503) ctx.skip("APP_PASSWORD is not set on Vercel yet");
    expect(login.status).toBe(200);
    cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toMatch(/^sd_session=/);
    const headers = { "content-type": "application/json", cookie };

    const s = await get("/api/sessions", { method: "POST", headers, body: JSON.stringify({ mode: "translation", inputMode: "text", minutes: 5 }) });
    expect(s.status).toBe(200);
    const session = (await s.json()) as { sessionId: string; items: { id: string; reference_answers: string[] }[] };
    sessionId = session.sessionId;
    const item = session.items[0];
    itemId = item.id;

    const started = Date.now();
    const a = await get("/api/attempts", {
      method: "POST",
      headers,
      body: JSON.stringify({
        sessionId,
        itemId,
        inputMode: "text",
        responseText: item.reference_answers[0],
        typing: { firstKeyMs: 1200, totalMs: 6000, keystrokes: 60, backspaces: 0, pasteBlocked: 0 },
      }),
    });
    const body = await a.json();
    console.log(`real grading took ${Date.now() - started} ms`, body.gradingError ?? "");
    expect(a.status).toBe(200);
    expect(body.gradingError).toBeNull();
    expect(body.passed).toBe(true);
    expect(body.grade.meaning).toMatch(/full|minor_shift/);
    // grader-v3: one target sentence ("Řekni to takhle"), here his own (reference) sentence.
    expect(body.grade.target_sentence.trim()).not.toBe("");
    console.log("target:", body.grade.target_sentence);
  });
});
