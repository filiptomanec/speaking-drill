import { countWords, tokens } from "@/lib/metrics";
import type { Grade } from "@/lib/types";

/**
 * The sentence shown as "Řekni to takhle" and used as the repeat target.
 * grader-v3+ returns it directly; older stored grades fall back to their minimal correction
 * (or the simple version when that was too long to repeat).
 */
export function targetSentence(grade: Grade): string {
  const t = grade.target_sentence?.trim();
  if (t) return t;
  const min = grade.minimal_correction?.trim() ?? "";
  if (min && countWords(min) <= 30) return min;
  return grade.natural_simple?.trim() || min;
}

/**
 * Whether the learner has to say the target sentence again. Skipped only when the answer
 * passed and was already correct and natural (cosmetic slips aside).
 */
export function needsRepeat(grade: Grade, passed: boolean | null): boolean {
  if (!passed) return true;
  if (grade.errors.some((e) => e.severity !== "cosmetic")) return true;
  return grade.naturalness !== "natural";
}

/** Same words, ignoring case, punctuation and fillers – used to hide a target identical to the answer. */
export function sameWords(a: string, b: string) {
  return tokens(a).join(" ") === tokens(b).join(" ");
}
