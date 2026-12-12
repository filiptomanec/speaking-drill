import { createHmac, timingSafeEqual } from "node:crypto";
import { and, count, eq, gte } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { clientIp, LOGIN_WINDOW_MS, MAX_FAILURES_GLOBAL, MAX_FAILURES_PER_IP } from "@/lib/server/login";
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_S } from "@/lib/session";

function same(a: string, b: string) {
  // Compare HMACs so length differences don't leak through timing.
  const k = process.env.SESSION_SECRET ?? "";
  return timingSafeEqual(createHmac("sha256", k).update(a).digest(), createHmac("sha256", k).update(b).digest());
}

export async function POST(req: Request) {
  const password = process.env.APP_PASSWORD;
  if (!password || !process.env.SESSION_SECRET) {
    return NextResponse.json({ error: "Heslo zatím není nastavené (APP_PASSWORD)." }, { status: 503 });
  }
  const ip = clientIp(req);
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const f = schema.authFailures;
  const [[perIp], [global]] = await Promise.all([
    db.select({ n: count() }).from(f).where(and(eq(f.ip, ip), gte(f.created_at, since))),
    db.select({ n: count() }).from(f).where(gte(f.created_at, since)),
  ]);
  if (perIp.n >= MAX_FAILURES_PER_IP || global.n >= MAX_FAILURES_GLOBAL) {
    return NextResponse.json({ error: "Moc špatných pokusů. Zkus to za 15 minut." }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const given = typeof body.password === "string" ? body.password : "";
  if (!same(given, password)) {
    await db.insert(f).values({ ip });
    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === "test" ? 0 : 600));
    return NextResponse.json({ error: "Špatné heslo." }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && !req.url.startsWith("http://localhost"),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_S,
  });
  return res;
}
