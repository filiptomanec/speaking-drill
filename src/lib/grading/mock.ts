import type { Grade } from "@/lib/types";
import type { GradeInput, GradeOutput, Grader } from "./grade";

/**
 * Development-only grader (GRADER=mock, never in production): returns a fixed,
 * plausible grade so the feedback UI can be exercised without an API key.
 */
export class MockGrader implements Grader {
  async grade(input: GradeInput): Promise<GradeOutput> {
    await new Promise((r) => setTimeout(r, 600));
    const words = input.responseText.trim().split(/\s+/);
    const ref = input.item.reference_answers[0] ?? input.responseText;
    const span = words.slice(0, Math.min(3, words.length)).join(" ");
    const grade: Grade = {
      meaning: words.length > 3 ? "full" : "partial",
      meaning_note_cs: "Mock: význam sedí.",
      errors:
        words.length > 3
          ? [
              { span, category: "preposition", severity: "noticeable", correction: span.toLowerCase(), explanation_cs: "Mock: ukázková poznámka k předložce." },
              { span: words[words.length - 1], category: "article", severity: "cosmetic", correction: words[words.length - 1], explanation_cs: "Mock: drobnost." },
            ]
          : [],
      naturalness: "understandable_but_unnatural",
      minimal_correction: ref,
      natural_simple: ref,
      natural_idiomatic: input.item.reference_answers[1] ?? ref,
      phrase_to_remember: { phrase: input.item.target_phrase || "mock phrase", explanation_cs: "Mock: fráze k zapamatování." },
      avoided_hard_part: false,
      avoided_note_cs: "",
    };
    return { grade, raw: { mock: true }, model: "mock", promptVersion: "mock" };
  }
}
