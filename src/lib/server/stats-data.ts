import "server-only";
import { io } from "next/cache";
import type { Mode } from "@/lib/config";
import type { StatAttempt } from "@/lib/stats";
import { createClient } from "@/lib/supabase/server";

/** Call only after `await io()` (or another request-time API) in the same render. */
export function daysAgo(days: number) {
  return new Date(Date.now() - days * 86400000);
}

/** Attempts from the last `weeks` weeks for the signed-in user (RLS scopes the rows). */
export async function loadStatAttempts(weeks = 9): Promise<StatAttempt[]> {
  const supabase = await createClient();
  await io();
  const since = new Date(Date.now() - weeks * 7 * 86400000).toISOString();
  const { data } = await supabase
    .from("attempts")
    .select(
      "created_at, input_mode, is_new_item, passed, on_time, excluded, first_word_latency_ms, words_per_minute, ms_per_reference_word, total_time_ms, grade, items(mode)",
    )
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(5000);
  return (data ?? []).map((r) => {
    const { items, ...rest } = r as typeof r & { items: { mode: Mode } | null };
    return {
      ...rest,
      mode: items?.mode ?? "translation",
      first_word_latency_ms: rest.first_word_latency_ms == null ? null : Number(rest.first_word_latency_ms),
      words_per_minute: rest.words_per_minute == null ? null : Number(rest.words_per_minute),
      ms_per_reference_word: rest.ms_per_reference_word == null ? null : Number(rest.ms_per_reference_word),
      total_time_ms: rest.total_time_ms == null ? null : Number(rest.total_time_ms),
    } as StatAttempt;
  });
}

export async function loadHomeData() {
  const supabase = await createClient();
  const [{ data: due }, { data: last }, { count: itemCount }] = await Promise.all([
    supabase.from("item_progress").select("items!inner(mode)").not("due_at", "is", null),
    supabase
      .from("sessions")
      .select("started_at, mode, input_mode, summary")
      .not("ended_at", "is", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("items").select("id", { count: "exact", head: true }).eq("active", true),
  ]);
  const dueByMode: Partial<Record<Mode, number>> = {};
  for (const r of due ?? []) {
    const mode = (r.items as unknown as { mode: Mode }).mode;
    dueByMode[mode] = (dueByMode[mode] ?? 0) + 1;
  }
  return { dueByMode, lastSession: last, itemCount: itemCount ?? 0 };
}
