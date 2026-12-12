import { isFiller } from "@/lib/metrics";
import type { Grade } from "@/lib/types";
import type { GradeInput, GradeOutput, Grader } from "./grade";

const failedOnce = new Set<string>();

/**
 * Fake grader for local tests (see fakesEnabled; never on Vercel). Deterministic:
 * - text containing "[fail]" always fails, "[fail-once]" fails the first time only;
 * - the exact reference answer passes with no errors;
 * - three words or fewer → meaning "partial" (not passed);
 * - anything longer passes with one noticeable and one cosmetic error, and its
 *   "minimal correction" is the answer without filler words;
 * - a second opinion always passes with no errors.
 */
export class MockGrader implements Grader {
  async grade(input: GradeInput, opts: { secondOpinion?: boolean } = {}): Promise<GradeOutput> {
    await new Promise((r) => setTimeout(r, 80));
    const text = input.responseText.trim();
    if (text.includes("[fail]")) throw new Error("Fake grader: forced failure");
    if (text.includes("[fail-once]") && !failedOnce.has(text)) {
      failedOnce.add(text);
      throw new Error("Fake grader: forced failure (once)");
    }
    const words = text.split(/\s+/).filter(Boolean);
    const ref = input.item.reference_answers[0] ?? text;
    const exact = text.toLowerCase() === ref.trim().toLowerCase();
    const clean = exact || !!opts.secondOpinion;
    const short = words.length <= 3 && !clean;
    const span = words.slice(0, Math.min(3, words.length)).join(" ");
    const grade: Grade = {
      meaning: short ? "partial" : "full",
      meaning_note_cs: clean ? "Fake: bez výhrad." : "Fake: význam sedí.",
      errors:
        clean || short
          ? []
          : [
              {
                span,
                category: "preposition",
                severity: "noticeable",
                correction: span.toLowerCase(),
                explanation_cs: "Fake: ukázková poznámka k předložce.",
              },
              {
                span: words[words.length - 1],
                category: "article",
                severity: "cosmetic",
                correction: words[words.length - 1],
                explanation_cs: "Fake: drobnost.",
              },
            ],
      naturalness: clean ? "natural" : "understandable_but_unnatural",
      // The "corrected" sentence is the answer without fillers, so a repeat of the same words passes.
      minimal_correction: clean ? text : words.filter((w) => !isFiller(w)).join(" "),
      natural_simple: ref,
      natural_idiomatic: input.item.reference_answers[1] ?? ref,
      phrase_to_remember: { phrase: input.item.target_phrase || "fake phrase", explanation_cs: "Fake: fráze k zapamatování." },
      avoided_hard_part: false,
      avoided_note_cs: "",
    };
    const model = opts.secondOpinion ? "fake-dispute" : "fake";
    return { grade, raw: { fake: true }, model, promptVersion: "fake" };
  }
}
