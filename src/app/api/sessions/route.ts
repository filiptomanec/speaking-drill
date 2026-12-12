import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { SECONDS_PER_ITEM, SESSION_MINUTES, type InputMode, type Mode } from "@/lib/config";
import { ITEM_COLUMNS } from "@/lib/server/db";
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
    const { supabase, user } = await requireOwner();
    const body = (await req.json()) as { mode: Mode; inputMode: InputMode; minutes: number };
    if (!["quick_answer", "translation"].includes(body.mode)) throw new HttpError(400, "bad mode");
    if (!["voice", "text"].includes(body.inputMode)) throw new HttpError(400, "bad input mode");
    if (!SESSION_MINUTES.includes(body.minutes as (typeof SESSION_MINUTES)[number]))
      throw new HttpError(400, "bad minutes");

    const target = Math.ceil((body.minutes * 60) / SECONDS_PER_ITEM[body.mode]) + 3;

    // 1) Review queue: items not mastered yet.
    const { data: due } = await supabase
      .from("item_progress")
      .select(`due_at, items!inner(${ITEM_COLUMNS})`)
      .eq("user_id", user.id)
      .not("due_at", "is", null)
      .eq("items.mode", body.mode)
      .order("due_at", { ascending: true })
      .limit(Math.ceil(target / 2));
    const dueItems = (due ?? []).map((r) => r.items as unknown as Item);

    // 2) New items (never attempted), easiest levels first with variety.
    const { data: seen } = await supabase.from("item_progress").select("item_id").eq("user_id", user.id);
    const seenIds = new Set((seen ?? []).map((r) => r.item_id as string));
    const { data: all, error } = await supabase
      .from("items")
      .select(ITEM_COLUMNS)
      .eq("mode", body.mode)
      .eq("active", true)
      .limit(1000);
    if (error) throw error;
    const fresh = (all ?? []).filter((i) => !seenIds.has(i.id)) as Item[];
    const byLevel = [1, 2, 3, 4, 5].flatMap((lvl) => shuffle(fresh.filter((i) => i.level === lvl)));
    // Take from the lowest available levels but mix in up to one level above.
    const newItems = shuffle(byLevel.slice(0, Math.max(0, target - dueItems.length) * 2)).slice(
      0,
      Math.max(0, target - dueItems.length),
    );

    let items = spreadSituations(shuffle([...dueItems, ...newItems]));
    if (items.length === 0) {
      // Everything mastered: recycle random items so the session still works.
      items = shuffle((all ?? []) as Item[]).slice(0, target);
    }
    if (items.length === 0) throw new HttpError(409, "V databázi zatím nejsou žádné položky.");

    const { data: session, error: sErr } = await supabase
      .from("sessions")
      .insert({ mode: body.mode, input_mode: body.inputMode, planned_minutes: body.minutes })
      .select("id, started_at")
      .single();
    if (sErr) throw sErr;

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
