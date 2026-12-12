import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readCookie } from "@/lib/auth";
import { clientIp } from "@/lib/server/login";
import { createSessionToken, SESSION_MAX_AGE_S, verifySessionToken } from "@/lib/session";
import { fakesEnabled, isLocalDatabaseUrl } from "@/lib/test-mode";

const saved = { ...process.env };
beforeEach(() => {
  process.env.SESSION_SECRET = "s".repeat(64);
  process.env.APP_PASSWORD = "correct horse";
});
afterEach(() => {
  process.env = { ...saved };
});

describe("session token", () => {
  it("a fresh token is valid", async () => {
    expect(await verifySessionToken(await createSessionToken())).toBe(true);
  });

  it("expires after the max age", async () => {
    const t0 = Date.UTC(2026, 0, 1);
    const token = await createSessionToken(t0);
    expect(await verifySessionToken(token, t0 + (SESSION_MAX_AGE_S - 10) * 1000)).toBe(true);
    expect(await verifySessionToken(token, t0 + (SESSION_MAX_AGE_S + 10) * 1000)).toBe(false);
  });

  it("rejects tampering with the signature or the expiry", async () => {
    const token = await createSessionToken();
    const [v, exp, sig] = token.split(".");
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    expect(await verifySessionToken(`${v}.${exp}.${flipped}`)).toBe(false);
    expect(await verifySessionToken(`${v}.${Number(exp) + 3600}.${sig}`)).toBe(false);
    expect(await verifySessionToken(`v2.${exp}.${sig}`)).toBe(false);
    expect(await verifySessionToken("garbage")).toBe(false);
    expect(await verifySessionToken(undefined)).toBe(false);
  });

  it("changing the password or the secret signs everyone out", async () => {
    const token = await createSessionToken();
    process.env.APP_PASSWORD = "new password";
    expect(await verifySessionToken(token)).toBe(false);
    process.env.APP_PASSWORD = "correct horse";
    process.env.SESSION_SECRET = "t".repeat(64);
    expect(await verifySessionToken(token)).toBe(false);
  });

  it("nothing verifies without a password or secret", async () => {
    const token = await createSessionToken();
    delete process.env.APP_PASSWORD;
    expect(await verifySessionToken(token)).toBe(false);
    await expect(createSessionToken()).rejects.toThrow();
  });
});

describe("request helpers", () => {
  it("reads one cookie out of a header", () => {
    const req = new Request("http://x", { headers: { cookie: "a=1; sd_session=v1.2.abc%3D; b=2" } });
    expect(readCookie(req, "sd_session")).toBe("v1.2.abc=");
    expect(readCookie(req, "missing")).toBeUndefined();
    expect(readCookie(new Request("http://x"), "a")).toBeUndefined();
  });

  it("takes the client IP from x-real-ip, then the first x-forwarded-for entry", () => {
    expect(clientIp(new Request("http://x", { headers: { "x-real-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" } }))).toBe("1.1.1.1");
    expect(clientIp(new Request("http://x", { headers: { "x-forwarded-for": "3.3.3.3, 10.0.0.1" } }))).toBe("3.3.3.3");
    expect(clientIp(new Request("http://x"))).toBe("unknown");
  });
});

describe("test-mode switch", () => {
  it("recognises local database URLs only", () => {
    expect(isLocalDatabaseUrl("postgres://u@127.0.0.1:5433/db")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://u@localhost/db")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb")).toBe(false);
    expect(isLocalDatabaseUrl(undefined)).toBe(false);
    expect(isLocalDatabaseUrl("not a url")).toBe(false);
  });

  it("E2E fakes need a local database and can never turn on in a Vercel deployment", () => {
    process.env.E2E_FAKES = "1";
    process.env.DATABASE_URL = "postgres://u@127.0.0.1:5433/db";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    expect(fakesEnabled()).toBe(true);
    process.env.VERCEL = "1";
    expect(fakesEnabled()).toBe(false);
    delete process.env.VERCEL;
    process.env.VERCEL_ENV = "production";
    expect(fakesEnabled()).toBe(false);
    delete process.env.VERCEL_ENV;
    process.env.DATABASE_URL = "postgresql://u:p@ep-x.neon.tech/neondb";
    expect(fakesEnabled()).toBe(false);
  });

  it("GRADER=mock only works outside production builds", () => {
    delete process.env.E2E_FAKES;
    process.env.GRADER = "mock";
    (process.env as Record<string, string>).NODE_ENV = "development";
    expect(fakesEnabled()).toBe(true);
    (process.env as Record<string, string>).NODE_ENV = "production";
    expect(fakesEnabled()).toBe(false);
  });
});
