import { and, asc, eq, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { SECONDS_PER_ITEM, SESSION_MINUTES, type InputMode, type Mode } from "@/lib/config";
import { itemColumns } from "@/lib/server/db";
import type { Item } from "@/lib/types";

function shuffle<T>(arr: T[]) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Avoid two items from the same situation in a row where possible. */
function spreadSituations(items: Item[]) {
  const out: Item[] = [];
  const pool = [...items];
  while (pool.length) {
    const prev = out[out.length - 1]?.situation;
    const idx = pool.findIndex((i) => i.situation !== prev);
    out.push(pool.splice(idx === -1 ? 0 : idx, 1)[0]);
  }
  return out;
}

export async function POST(req: Request) {
  try {
    await requireOwner();
    const body = (await req.json()) as { mode: Mode; inputMode: InputMode; minutes: number };
    if (!["quick_answer", "translation"].includes(body.mode)) throw new HttpError(400, "bad mode");
    if (!["voice", "text"].includes(body.inputMode)) throw new HttpError(400, "bad input mode");
    if (!SESSION_MINUTES.includes(body.minutes as (typeof SESSION_MINUTES)[number]))
      throw new HttpError(400, "bad minutes");

    const target = Math.ceil((body.minutes * 60) / SECONDS_PER_ITEM[body.mode]) + 3;
    const { items: itemsT, itemProgress } = schema;

    // 1) Review queue: items not mastered yet.
    const dueItems: Item[] = await db
      .select(itemColumns)
      .from(itemProgress)
      .innerJoin(itemsT, eq(itemsT.id, itemProgress.item_id))
      .where(and(isNotNull(itemProgress.due_at), eq(itemsT.mode, body.mode), eq(itemsT.active, true)))
      .orderBy(asc(itemProgress.due_at))
      .limit(Math.ceil(target / 2));

    // 2) New items (never attempted), easiest levels first with variety.
    const seen = await db.select({ item_id: itemProgress.item_id }).from(itemProgress);
    const seenIds = new Set(seen.map((r) => r.item_id));
    const all: Item[] = await db
      .select(itemColumns)
      .from(itemsT)
      .where(and(eq(itemsT.mode, body.mode), eq(itemsT.active, true)))
      .limit(1000);
    const fresh = all.filter((i) => !seenIds.has(i.id));
    const byLevel = [1, 2, 3, 4, 5].flatMap((lvl) => shuffle(fresh.filter((i) => i.level === lvl)));
    // Take from the lowest available levels but mix in up to one level above.
    const newItems = shuffle(byLevel.slice(0, Math.max(0, target - dueItems.length) * 2)).slice(
      0,
      Math.max(0, target - dueItems.length),
    );

    let items = spreadSituations(shuffle([...dueItems, ...newItems]));
    if (items.length === 0) {
      // Everything mastered: recycle random items so the session still works.
      items = shuffle(all).slice(0, target);
    }
    if (items.length === 0) throw new HttpError(409, "V databázi zatím nejsou žádné položky.");

    const [session] = await db
      .insert(schema.sessions)
      .values({ mode: body.mode, input_mode: body.inputMode, planned_minutes: body.minutes })
      .returning({ id: schema.sessions.id, started_at: schema.sessions.started_at });

    return NextResponse.json({
      sessionId: session.id,
      startedAt: session.started_at,
      items,
      dueCount: dueItems.length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
