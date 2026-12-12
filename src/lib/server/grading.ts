import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computePassed, getGrader } from "@/lib/grading/grade";
import type { InputMode } from "@/lib/config";
import type { Grade, Item } from "@/lib/types";
import { assertGradeBudget, recomputeProgress } from "./db";

/** Grades a stored attempt and writes the result back. */
export async function gradeStoredAttempt(args: {
  supabase: SupabaseClient;
  userId: string;
  attemptId: string;
  item: Item;
  responseText: string;
  inputMode: InputMode;
  onTimeIfPassed: boolean | null;
}): Promise<{ grade: Grade | null; passed: boolean | null; onTime: boolean | null; error: string | null }> {
  const { supabase, userId, attemptId, item, responseText, inputMode } = args;
  await assertGradeBudget(supabase, userId);
  try {
    const out = await getGrader().grade({ item, responseText, inputMode });
    const passed = computePassed(out.grade);
    // Speed is only counted for passed answers.
    const onTime = passed ? args.onTimeIfPassed : false;
    await supabase
      .from("attempts")
      .update({
        meaning: out.grade.meaning,
        passed,
        on_time: onTime,
        grade: out.grade,
        grader_raw: out.raw,
        grader_model: out.model,
        grader_prompt_version: out.promptVersion,
        grading_error: null,
      })
      .eq("id", attemptId);
    await recomputeProgress(supabase, userId, item.id);
    return { grade: out.grade, passed, onTime, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("grading failed", message);
    await supabase.from("attempts").update({ grading_error: message.slice(0, 500) }).eq("id", attemptId);
    return { grade: null, passed: null, onTime: null, error: message };
  }
}
