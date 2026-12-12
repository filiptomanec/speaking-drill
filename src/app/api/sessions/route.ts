import { and, asc, eq, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { SESSION_MINUTES, type InputMode, type Mode } from "@/lib/config";
import { itemColumns } from "@/lib/server/db";
import { pickSessionItems, sessionTarget } from "@/lib/session-items";
import type { Item } from "@/lib/types";

export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = ((await req.json().catch(() => null)) ?? {}) as { mode: Mode; inputMode: InputMode; minutes: number };
    if (!["quick_answer", "translation"].includes(body.mode)) throw new HttpError(400, "bad mode");
    if (!["voice", "text"].includes(body.inputMode)) throw new HttpError(400, "bad input mode");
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
