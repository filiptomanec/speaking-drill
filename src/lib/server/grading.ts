import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { computePassed, getGrader } from "@/lib/grading/grade";
import type { InputMode } from "@/lib/config";
import type { Grade, Item } from "@/lib/types";
import { assertGradeBudget, recomputeProgress } from "./db";

/** Grades a stored attempt and writes the result back. */
export async function gradeStoredAttempt(args: {
  attemptId: string;
  item: Item;
  responseText: string;
  inputMode: InputMode;
  onTimeIfPassed: boolean | null;
}): Promise<{ grade: Grade | null; passed: boolean | null; onTime: boolean | null; error: string | null }> {
  const { attemptId, item, responseText, inputMode } = args;
  await assertGradeBudget();
  try {
    const out = await getGrader().grade({ item, responseText, inputMode });
    const passed = computePassed(out.grade);
    // Speed is only counted for passed answers.
    const onTime = passed ? args.onTimeIfPassed : false;
    await db
      .update(schema.attempts)
      .set({
        meaning: out.grade.meaning,
        passed,
        on_time: onTime,
        grade: out.grade,
        grader_raw: out.raw,
        grader_model: out.model,
        grader_prompt_version: out.promptVersion,
        grading_error: null,
      })
      .where(eq(schema.attempts.id, attemptId));
    await recomputeProgress(item.id);
    return { grade: out.grade, passed, onTime, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("grading failed", message);
    await db
      .update(schema.attempts)
      .set({ grading_error: message.slice(0, 500) })
      .where(eq(schema.attempts.id, attemptId));
    return { grade: null, passed: null, onTime: null, error: message };
  }
}
