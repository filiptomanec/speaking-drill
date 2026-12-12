import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { GRADER_PROMPT_VERSION, MODELS, type InputMode } from "@/lib/config";
import type { Grade, Item } from "@/lib/types";
import { buildGradeUserMessage, GRADER_SYSTEM_PROMPT } from "./prompt";
import { MockGrader } from "./mock";

export const GradeSchema = z.object({
  meaning: z.enum(["full", "minor_shift", "partial", "wrong", "no_answer"]),
  meaning_note_cs: z.string(),
  errors: z.array(
    z.object({
      span: z.string(),
      category: z.enum([
        "article",
        "tense",
        "preposition",
        "word_order",
        "agreement",
        "wrong_word",
        "collocation",
        "czechism",
        "missing_word",
        "other",
      ]),
      severity: z.enum(["blocks_understanding", "noticeable", "cosmetic"]),
      correction: z.string(),
      explanation_cs: z.string(),
    }),
  ),
  naturalness: z.enum(["natural", "understandable_but_unnatural", "awkward"]),
  minimal_correction: z.string(),
  natural_simple: z.string(),
  natural_idiomatic: z.string(),
  phrase_to_remember: z.object({ phrase: z.string(), explanation_cs: z.string() }),
  avoided_hard_part: z.boolean(),
  avoided_note_cs: z.string(),
});

export type GradeInput = {
  item: Item;
  responseText: string;
  inputMode: InputMode;
};

export type GradeOutput = {
  grade: Grade;
  raw: unknown;
  model: string;
  promptVersion: string;
};

export interface Grader {
  grade(input: GradeInput, opts?: { secondOpinion?: boolean }): Promise<GradeOutput>;
}

/** "Splněno" is computed here, never by the model. */
export function computePassed(grade: Grade): boolean {
  const meaningOk = grade.meaning === "full" || grade.meaning === "minor_shift";
  const blocking = grade.errors.some((e) => e.severity === "blocks_understanding");
  return meaningOk && !blocking;
}

export class ClaudeGrader implements Grader {
  private client: Anthropic;

  constructor(private model: string = MODELS.grader) {
    this.client = new Anthropic();
  }

  async grade(input: GradeInput, opts: { secondOpinion?: boolean } = {}): Promise<GradeOutput> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 8000,
      // Refusals are unlikely here; fall back to another model if one happens.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        {
          type: "text",
          text: GRADER_SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        {
          role: "user",
          content: buildGradeUserMessage(input.item, input.responseText, input.inputMode, opts),
        },
      ],
      output_config: {
        effort: opts.secondOpinion ? "medium" : "low",
        format: betaZodOutputFormat(GradeSchema),
      },
    });

    if (response.stop_reason === "refusal") {
      throw new Error("Hodnotitel odmítl odpověď posoudit.");
    }
    if (!response.parsed_output) {
      throw new Error(`Hodnocení se nepodařilo načíst (stop_reason: ${response.stop_reason}).`);
    }
    // Keep the raw response (minus the duplicated parsed copy) for audits.
    const { parsed_output: _parsed, ...raw } = response;
    void _parsed;
    return {
      grade: response.parsed_output as Grade,
      raw,
      model: response.model ?? this.model,
      promptVersion: GRADER_PROMPT_VERSION,
    };
  }
}

export function getGrader(purpose: "default" | "dispute" = "default"): Grader {
  if (process.env.GRADER === "mock" && process.env.NODE_ENV !== "production") return new MockGrader();
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  return new ClaudeGrader(purpose === "dispute" ? MODELS.disputeGrader : MODELS.grader);
}
