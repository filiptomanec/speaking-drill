import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { isOnTime } from "@/lib/metrics";
import { loadItem } from "@/lib/server/db";
import { gradeStoredAttempt } from "@/lib/server/grading";

export const maxDuration = 60;

/** Retry grading after a failure. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/grade">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    const a = schema.attempts;
    const [row] = await db
      .select({
        id: a.id,
        item_id: a.item_id,
        input_mode: a.input_mode,
        response_text: a.response_text,
        metrics: a.metrics,
        grade: a.grade,
      })
      .from(a)
      .where(eq(a.id, id))
      .limit(1);
    if (!row || !row.metrics) throw new HttpError(404, "attempt not found");
    // Only a failed grading is retried; a graded attempt would be paid for twice.
    if (row.grade) throw new HttpError(409, "Pokus už je ohodnocený.");
    const item = await loadItem(row.item_id);
    const graded = await gradeStoredAttempt({
      attemptId: row.id,
      item,
      responseText: row.response_text,
      inputMode: row.input_mode,
      onTimeIfPassed: isOnTime(item.mode, row.input_mode, row.metrics),
    });
    return NextResponse.json({ ...graded, gradingError: graded.error });
  } catch (err) {
    return errorResponse(err);
  }
}
