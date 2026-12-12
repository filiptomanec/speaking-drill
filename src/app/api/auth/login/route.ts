import { createHmac, timingSafeEqual } from "node:crypto";
import { gte, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_S } from "@/lib/session";

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;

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
  const since = new Date(Date.now() - WINDOW_MS);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.authFailures)
    .where(gte(schema.authFailures.created_at, since));
  if (n >= MAX_FAILURES) {
    return NextResponse.json({ error: "Moc špatných pokusů. Zkus to za 15 minut." }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as { password?: string };
  if (!same(body.password ?? "", password)) {
    await db.insert(schema.authFailures).values({});
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.json({ error: "Špatné heslo." }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_S,
  });
  return res;
}
