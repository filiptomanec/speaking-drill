import { describe, expect, it } from "vitest";
import { computePassed, GradeSchema } from "@/lib/grading/grade";
import { buildGradeUserMessage } from "@/lib/grading/prompt";
import type { Grade, Item } from "@/lib/types";

const base: Grade = {
  meaning: "full",
  meaning_note_cs: "",
  errors: [],
  naturalness: "natural",
  target_sentence: "We need it.",
  natural_idiomatic: "We need it.",
  phrase_to_remember: { phrase: "need it", explanation_cs: "" },
  avoided_hard_part: false,
  avoided_note_cs: "",
};
const e = (severity: Grade["errors"][number]["severity"]) => ({ span: "a", category: "article" as const, severity, correction: "the", explanation_cs: "" });

describe("computePassed", () => {
  it.each([
    ["full", [], true],
    ["minor_shift", [], true],
    ["full", [e("noticeable"), e("cosmetic")], true],
    ["partial", [], false],
    ["wrong", [], false],
    ["no_answer", [], false],
    ["full", [e("blocks_understanding")], false],
    ["minor_shift", [e("cosmetic"), e("blocks_understanding")], false],
  ] as const)("meaning %s with %o → %s", (meaning, errors, expected) => {
    expect(computePassed({ ...base, meaning, errors: [...errors] })).toBe(expected);
  });
});

describe("GradeSchema", () => {
  it("accepts a complete grade", () => {
    expect(GradeSchema.parse({ ...base, errors: [e("noticeable")] })).toBeTruthy();
  });
  it("rejects unknown categories, severities and missing fields", () => {
    expect(GradeSchema.safeParse({ ...base, errors: [{ ...e("noticeable"), category: "spelling" }] }).success).toBe(false);
    expect(GradeSchema.safeParse({ ...base, errors: [{ ...e("noticeable"), severity: "huge" }] }).success).toBe(false);
    expect(GradeSchema.safeParse({ ...base, meaning: "great" }).success).toBe(false);
    const { avoided_note_cs: _drop, ...missing } = base;
    void _drop;
    expect(GradeSchema.safeParse(missing).success).toBe(false);
  });
});

describe("buildGradeUserMessage", () => {
  const item: Item = {
    id: "1",
    mode: "translation",
    prompt: "Nemusíš to dělat dnes.",
    context: "Na standupu.",
    situation: "standup",
    communicative_function: "explain",
    grammar_target: "don't have to",
    level: 2,
    meaning_units: [{ type: "negation", value: "no obligation" }],
    reference_answers: ["You don't have to do it today.", "No need to do it today."],
    target_phrase: "don't have to",
    tags: [],
  };

  it("contains the task, references, input type and the answer in a delimited block", () => {
    const msg = buildGradeUserMessage(item, "  You mustn't do it today ", "voice");
    expect(msg).toContain("Exercise: translation (Czech → English)");
    expect(msg).toContain("Czech sentence: Nemusíš to dělat dnes.");
    expect(msg).toContain("Situation: standup – Na standupu.");
    expect(msg).toContain("- negation: no obligation");
    expect(msg).toContain("1. You don't have to do it today.\n2. No need to do it today.");
    expect(msg).toContain("Input: spoken (automatic transcript)");
    expect(msg).toContain("<learner_answer>\nYou mustn't do it today\n</learner_answer>");
    expect(msg).not.toContain("disagreed");
  });

  it("quick answers, typed input, empty answers and second opinions", () => {
    const msg = buildGradeUserMessage({ ...item, mode: "quick_answer", prompt: "What did you do?", meaning_units: [] }, "", "text", {
      secondOpinion: true,
    });
    expect(msg).toContain("Exercise: quick_answer\nQuestion: What did you do?");
    expect(msg).toContain("Optional ideas for a fuller answer (he does not see them; never required):\n- (none listed)");
    expect(msg).toContain("Input: typed");
    expect(msg).toContain("<learner_answer>\n(empty)\n</learner_answer>");
    expect(msg).toContain("The learner disagreed");
  });
});
