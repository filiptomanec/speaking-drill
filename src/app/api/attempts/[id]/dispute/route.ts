import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { computePassed, getGrader } from "@/lib/grading/grade";
import { isOnTime } from "@/lib/metrics";
import { assertGradeBudget, loadItem, recomputeProgress } from "@/lib/server/db";

export const maxDuration = 120;

/** "Nesouhlasím" – second opinion from a stronger model, stored as a dispute case. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/dispute">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    await assertGradeBudget();
    const a = schema.attempts;
    const [row] = await db
      .select({
        id: a.id,
        item_id: a.item_id,
        input_mode: a.input_mode,
        response_text: a.response_text,
        grade: a.grade,
        passed: a.passed,
        metrics: a.metrics,
        disputed: a.disputed,
      })
      .from(a)
      .where(eq(a.id, id))
      .limit(1);
    if (!row) throw new HttpError(404, "attempt not found");
    // One second opinion per attempt, and only of an existing grade (each is a paid call).
    if (!row.grade) throw new HttpError(409, "Pokus zatím nemá hodnocení.");
    if (row.disputed) throw new HttpError(409, "Druhý názor už byl vyžádaný.");
    const item = await loadItem(row.item_id);
    const out = await getGrader("dispute").grade(
      { item, responseText: row.response_text, inputMode: row.input_mode },
      { secondOpinion: true },
    );
    const secondPassed = computePassed(out.grade);
    await db.insert(schema.disputes).values({
      attempt_id: row.id,
      original_grade: row.grade,
      original_passed: row.passed,
      second_grade: out.grade,
      second_raw: out.raw,
      second_model: out.model,
      second_prompt_version: out.promptVersion,
      second_passed: secondPassed,
    });
    // The second opinion becomes the verdict used everywhere (pass rate, error stats); the
    // original grade stays in `disputes`. grader_model / grader_raw keep describing the
    // first grading; the second one's model and raw output are in `disputes` too.
    const onTime = secondPassed && row.metrics ? isOnTime(item.mode, row.input_mode, row.metrics) : false;
    await db
      .update(a)
      .set({ disputed: true, passed: secondPassed, on_time: onTime, meaning: out.grade.meaning, grade: out.grade })
      .where(eq(a.id, row.id));
    await recomputeProgress(item.id);
    return NextResponse.json({ grade: out.grade, passed: secondPassed, onTime, model: out.model });
  } catch (err) {
    return errorResponse(err);
  }
}
