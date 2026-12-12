import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { computePassed, getGrader } from "@/lib/grading/grade";
import { isOnTime } from "@/lib/metrics";
import { assertGradeBudget, loadItem, recomputeProgress } from "@/lib/server/db";
import type { AttemptMetrics } from "@/lib/types";

export const maxDuration = 120;

/** "Nesouhlasím" – second opinion from a stronger model, stored as a dispute case. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/dispute">) {
  try {
    const { id } = await ctx.params;
    const { supabase, user } = await requireOwner();
    await assertGradeBudget(supabase, user.id);
    const { data: a } = await supabase
      .from("attempts")
      .select("id, item_id, input_mode, response_text, grade, passed, metrics")
      .eq("id", id)
      .single();
    if (!a) throw new HttpError(404, "attempt not found");
    const item = await loadItem(supabase, a.item_id);
    const out = await getGrader("dispute").grade(
      { item, responseText: a.response_text, inputMode: a.input_mode },
      { secondOpinion: true },
    );
    const secondPassed = computePassed(out.grade);
    const { error } = await supabase.from("disputes").insert({
      attempt_id: a.id,
      original_grade: a.grade,
      original_passed: a.passed,
      second_grade: out.grade,
      second_raw: out.raw,
      second_model: out.model,
      second_prompt_version: out.promptVersion,
      second_passed: secondPassed,
    });
    if (error) throw error;
    // The second opinion becomes the verdict used by stats; the original stays in `disputes`.
    const onTime = secondPassed ? isOnTime(item.mode, a.input_mode, a.metrics as AttemptMetrics) : false;
    await supabase
      .from("attempts")
      .update({ disputed: true, passed: secondPassed, on_time: onTime, meaning: out.grade.meaning })
      .eq("id", a.id);
    await recomputeProgress(supabase, user.id, item.id);
    return NextResponse.json({ grade: out.grade, passed: secondPassed, onTime, model: out.model });
  } catch (err) {
    return errorResponse(err);
  }
}
