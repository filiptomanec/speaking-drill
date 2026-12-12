import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { SECONDS_PER_ITEM, SESSION_MINUTES, type InputMode, type Mode } from "@/lib/config";
import { PRACTICE_SIZE } from "@/lib/focus";
import { itemColumns } from "@/lib/server/db";
import { pickSessionItems, sessionTarget } from "@/lib/session-items";
import type { Item } from "@/lib/types";

export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = ((await req.json().catch(() => null)) ?? {}) as { mode: Mode; inputMode: InputMode; minutes: number; itemIds?: unknown };
    const inputOk = ["voice", "text"].includes(body.inputMode);
    // "Procvičit" from the stats page: exactly these sentences, in this order, no time limit.
    if (body.itemIds !== undefined) {
      if (!inputOk) throw new HttpError(400, "bad input mode");
      return await practiceSession(body.itemIds, body.inputMode);
    }
    if (!["quick_answer", "translation"].includes(body.mode)) throw new HttpError(400, "bad mode");
    if (!inputOk) throw new HttpError(400, "bad input mode");
    if (!SESSION_MINUTES.includes(body.minutes as (typeof SESSION_MINUTES)[number]))
      throw new HttpError(400, "bad minutes");

    const target = sessionTarget(body.mode, body.minutes);
    const { items: itemsT, itemProgress } = schema;

    // 1) Review queue: items not mastered yet.
    const dueItems: Item[] = await db
      .select(itemColumns)
      .from(itemProgress)
      .innerJoin(itemsT, eq(itemsT.id, itemProgress.item_id))
      .where(and(isNotNull(itemProgress.due_at), eq(itemsT.mode, body.mode), eq(itemsT.active, true)))
      .orderBy(asc(itemProgress.due_at))
      .limit(100);

    // 2) New items (never attempted), easiest levels first with variety.
    const seen = await db.select({ item_id: itemProgress.item_id }).from(itemProgress);
    const seenIds = new Set(seen.map((r) => r.item_id));
    const all: Item[] = await db
      .select(itemColumns)
      .from(itemsT)
      .where(and(eq(itemsT.mode, body.mode), eq(itemsT.active, true)))
      .limit(1000);
    const { items, dueCount } = pickSessionItems({ due: dueItems, all, seenIds, target });
    if (items.length === 0) throw new HttpError(409, "V databázi zatím nejsou žádné položky.");

    const [session] = await db
      .insert(schema.sessions)
      .values({ mode: body.mode, input_mode: body.inputMode, planned_minutes: body.minutes })
      .returning({ id: schema.sessions.id, started_at: schema.sessions.started_at });

    return NextResponse.json({
      sessionId: session.id,
      startedAt: session.started_at,
      items,
      dueCount,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function practiceSession(raw: unknown, inputMode: InputMode) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PRACTICE_SIZE * 2 || !raw.every((x) => typeof x === "string" && UUID.test(x)))
    throw new HttpError(400, "bad item ids");
  const ids = [...new Set(raw as string[])];
  const found: Item[] = await db
    .select(itemColumns)
    .from(schema.items)
    .where(and(inArray(schema.items.id, ids), eq(schema.items.active, true)));
  const byId = new Map(found.map((i) => [i.id, i]));
  const items = ids.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  if (items.length === 0) throw new HttpError(409, "Tyhle věty už nejsou k dispozici.");
  // The session's mode is the most common one in the set (a set may mix both kinds).
  const quick = items.filter((i) => i.mode === "quick_answer").length;
  const mode: Mode = quick * 2 > items.length ? "quick_answer" : "translation";
  const seconds = items.reduce((s, i) => s + SECONDS_PER_ITEM[i.mode], 0);
  const [session] = await db
    .insert(schema.sessions)
    .values({ mode, input_mode: inputMode, planned_minutes: Math.max(1, Math.ceil(seconds / 60)) })
    .returning({ id: schema.sessions.id, started_at: schema.sessions.started_at });
  return NextResponse.json({ sessionId: session.id, startedAt: session.started_at, items, dueCount: 0, mode });
}
