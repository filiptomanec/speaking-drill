import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { isOnTime } from "@/lib/metrics";
import { loadItem } from "@/lib/server/db";
import { gradeStoredAttempt } from "@/lib/server/grading";
import type { AttemptMetrics } from "@/lib/types";

export const maxDuration = 60;

/** Retry grading after a failure. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/grade">) {
  try {
    const { id } = await ctx.params;
    const { supabase, user } = await requireOwner();
    const { data: a } = await supabase
      .from("attempts")
      .select("id, item_id, input_mode, response_text, metrics")
      .eq("id", id)
      .single();
    if (!a) throw new HttpError(404, "attempt not found");
    const item = await loadItem(supabase, a.item_id);
    const metrics = a.metrics as AttemptMetrics;
    const graded = await gradeStoredAttempt({
      supabase,
      userId: user.id,
      attemptId: a.id,
      item,
      responseText: a.response_text,
      inputMode: a.input_mode,
      onTimeIfPassed: isOnTime(item.mode, a.input_mode, metrics),
    });
    return NextResponse.json({ ...graded, gradingError: graded.error });
  } catch (err) {
    return errorResponse(err);
  }
}
