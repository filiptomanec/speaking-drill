import { describe, expect, it } from "vitest";
import { POST as dispute } from "@/app/api/attempts/[id]/dispute/route";
import { POST as exclude } from "@/app/api/attempts/[id]/exclude/route";
import { POST as grade } from "@/app/api/attempts/[id]/grade/route";
import { POST as repeat } from "@/app/api/attempts/[id]/repeat/route";
import { POST as attempts } from "@/app/api/attempts/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as finish } from "@/app/api/sessions/[id]/finish/route";
import { POST as sessions } from "@/app/api/sessions/route";
import { POST as transcribe } from "@/app/api/transcribe/route";
import { MAX_FAILURES_GLOBAL, MAX_FAILURES_PER_IP } from "@/lib/server/login";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { call, db, schema } from "./helpers";

const id = "00000000-0000-4000-8000-000000000000";
const protectedRoutes = { sessions, attempts, transcribe, finish, grade, repeat, exclude, dispute };

describe("every API route needs the session cookie", () => {
  for (const [name, handler] of Object.entries(protectedRoutes)) {
    it(`${name}: 401 without a cookie and with a forged one`, async () => {
      expect((await call(handler, { cookie: null, body: {}, params: { id } })).status).toBe(401);
      expect((await call(handler, { cookie: `${SESSION_COOKIE}=v1.9999999999.forged`, body: {}, params: { id } })).status).toBe(401);
    });
  }
});

const loginAs = (password: unknown, ip = "1.2.3.4") =>
  call(login, { cookie: null, body: { password }, headers: { "x-forwarded-for": ip } });

describe("login", () => {
  it("the right password sets a valid httpOnly session cookie", async () => {
    const r = await loginAs(process.env.APP_PASSWORD);
    expect(r.status).toBe(200);
    const setCookie = r.res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    const token = decodeURIComponent(setCookie.split(";")[0].split("=").slice(1).join("="));
    expect(await verifySessionToken(token)).toBe(true);
  });

  it("a wrong password is rejected and recorded with the client IP", async () => {
    const r = await loginAs("nope", "5.5.5.5");
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("Špatné heslo.");
    const rows = await db.select().from(schema.authFailures);
    expect(rows.some((x) => x.ip === "5.5.5.5")).toBe(true);
    expect((await loginAs(12345, "5.5.5.5")).status).toBe(401);
  });

  it(`locks one IP after ${MAX_FAILURES_PER_IP} failures without locking the owner out elsewhere`, async () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP; i++) await loginAs("bad", "6.6.6.6");
    expect((await loginAs(process.env.APP_PASSWORD, "6.6.6.6")).status).toBe(429);
    expect((await loginAs(process.env.APP_PASSWORD, "7.7.7.7")).status).toBe(200);
  });

  it("ignores failures older than the window", async () => {
    const old = new Date(Date.now() - 16 * 60_000);
    await db.insert(schema.authFailures).values(Array.from({ length: 10 }, () => ({ ip: "8.8.8.8", created_at: old })));
    expect((await loginAs(process.env.APP_PASSWORD, "8.8.8.8")).status).toBe(200);
  });

  it("a global cap stops a distributed guesser", async () => {
    await db.insert(schema.authFailures).values(Array.from({ length: MAX_FAILURES_GLOBAL }, (_, i) => ({ ip: `10.0.${i >> 8}.${i & 255}` })));
    expect((await loginAs(process.env.APP_PASSWORD, "9.9.9.9")).status).toBe(429);
    await db.delete(schema.authFailures);
  });

  it("503 with a clear message when no password is configured", async () => {
    const saved = process.env.APP_PASSWORD;
    delete process.env.APP_PASSWORD;
    try {
      const r = await loginAs("anything");
      expect(r.status).toBe(503);
      expect(r.json.error).toMatch(/APP_PASSWORD/);
    } finally {
      process.env.APP_PASSWORD = saved;
    }
  });

  it("logout clears the cookie", async () => {
    const r = await call(logout, { cookie: null });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("set-cookie")).toMatch(new RegExp(`${SESSION_COOKIE}=;.*Max-Age=0`, "i"));
  });
});
