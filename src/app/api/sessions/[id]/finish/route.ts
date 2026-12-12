import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, requireOwner } from "@/lib/auth";
import { median } from "@/lib/metrics";

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/sessions/[id]/finish">) {
  try {
    const { id } = await ctx.params;
    const { supabase } = await requireOwner();
    const { data: attempts, error } = await supabase
      .from("attempts")
      .select(
        "id, item_id, passed, on_time, excluded, is_new_item, first_word_latency_ms, words_per_minute, ms_per_reference_word, total_time_ms, grade, response_text, items(prompt, mode)",
      )
      .eq("session_id", id)
      .order("created_at", { ascending: true });
    if (error) throw error;
    const valid = (attempts ?? []).filter((a) => !a.excluded && a.passed !== null);
    const passed = valid.filter((a) => a.passed);
    const passedOnTime = passed.filter((a) => a.on_time);
    const nums = (k: "first_word_latency_ms" | "words_per_minute" | "ms_per_reference_word") =>
      passed.map((a) => Number(a[k])).filter((x) => Number.isFinite(x) && x > 0);
    const summary = {
      attempts: valid.length,
      excluded: (attempts ?? []).length - valid.length,
      passed: passed.length,
      passedOnTime: passedOnTime.length,
      newItems: valid.filter((a) => a.is_new_item).length,
      newPassedOnTime: valid.filter((a) => a.is_new_item && a.passed && a.on_time).length,
      medianLatencyMs: median(nums("first_word_latency_ms")),
      medianWpm: median(nums("words_per_minute")),
      medianMsPerRefWord: median(nums("ms_per_reference_word")),
      latencyN: nums("first_word_latency_ms").length,
      wpmN: nums("words_per_minute").length,
      msPerRefWordN: nums("ms_per_reference_word").length,
      toReview: valid
        .filter((a) => !a.passed || !a.on_time)
        .map((a) => ({
          prompt: (a.items as unknown as { prompt: string } | null)?.prompt ?? "",
          passed: a.passed,
          onTime: a.on_time,
        })),
    };
    await supabase.from("sessions").update({ ended_at: new Date().toISOString(), summary }).eq("id", id);
    return NextResponse.json(summary);
  } catch (err) {
    return errorResponse(err);
  }
}
