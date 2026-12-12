import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DAILY_GRADE_LIMIT } from "@/lib/config";
import { HttpError } from "@/lib/auth";
import type { Item } from "@/lib/types";

export const ITEM_COLUMNS =
  "id, mode, prompt, context, situation, communicative_function, grammar_target, level, meaning_units, reference_answers, target_phrase, tags";

export async function loadItem(supabase: SupabaseClient, itemId: string): Promise<Item> {
  const { data, error } = await supabase.from("items").select(ITEM_COLUMNS).eq("id", itemId).single();
  if (error || !data) throw new HttpError(404, "item not found");
  return data as Item;
}

function startOfTodayUtc() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

/** Throws 429 when the daily grading cap is reached. */
export async function assertGradeBudget(supabase: SupabaseClient, userId: string) {
  const since = startOfTodayUtc();
  const [a, d] = await Promise.all([
    supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .not("grader_model", "is", null)
      .gte("created_at", since),
    supabase
      .from("disputes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since),
  ]);
  const used = (a.count ?? 0) + (d.count ?? 0);
  if (used >= DAILY_GRADE_LIMIT) {
    throw new HttpError(429, `Denní limit hodnocení (${DAILY_GRADE_LIMIT}) je vyčerpaný.`);
  }
  return used;
}

/** Rebuilds the review-queue row of one item from its non-excluded attempts. */
export async function recomputeProgress(supabase: SupabaseClient, userId: string, itemId: string) {
  const { data: rows } = await supabase
    .from("attempts")
    .select("passed, on_time, created_at")
    .eq("user_id", userId)
    .eq("item_id", itemId)
    .eq("excluded", false)
    .not("passed", "is", null)
    .order("created_at", { ascending: true });
  const attempts = rows ?? [];
  if (!attempts.length) {
    await supabase.from("item_progress").delete().eq("user_id", userId).eq("item_id", itemId);
    return;
  }
  let consecutive = 0;
  let timesPassed = 0;
  for (const r of attempts) {
    const ok = r.passed === true && r.on_time !== false;
    if (r.passed) timesPassed++;
    consecutive = ok ? consecutive + 1 : 0;
  }
  const last = attempts[attempts.length - 1];
  const mastered = consecutive >= 1;
  await supabase.from("item_progress").upsert({
    user_id: userId,
    item_id: itemId,
    times_seen: attempts.length,
    times_passed: timesPassed,
    consecutive_passes: consecutive,
    last_passed: last.passed,
    last_seen_at: last.created_at,
    // Not mastered → comes back in the next sessions.
    due_at: mastered ? null : new Date().toISOString(),
  });
}
