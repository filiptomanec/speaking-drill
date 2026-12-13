import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { MODELS, MONOLOGUE_PROMPT_VERSION } from "@/lib/config";
import { isFiller } from "@/lib/metrics";
import type { CoachFeedback, RoundReview } from "@/lib/monologue";
import { fakesEnabled } from "@/lib/test-mode";

// Both system prompts are frozen text (cacheable). Bump MONOLOGUE_PROMPT_VERSION when they change.

const LEARNER = `The learner is a Czech software developer (React Native team lead in a mobile banking app) practising spoken English for job interviews and daily meetings in an international team. Level: B1 speaking. He understands well, but in real time he does not know what to say, builds sentences slowly and searches for words.`;

export const COACH_SYSTEM_PROMPT = `${LEARNER}

The exercise ("three times faster", the 4/3/2 technique): he answers one open question in a short monologue, then says the SAME content again in less time, and once more in even less (90 s, 60 s, 45 s). Repeating his own content frees his attention for HOW to say it, and the time pressure makes the wording automatic. Between the first and the second take he reads your feedback for about 15 seconds on a phone. It must help him say the same thing again more fluently and a bit more correctly – nothing else.

You get the question, the automatic transcript of his first take (speech recognition: ignore punctuation, capitalisation, fillers, repetitions and false starts; never report something that is plausibly a transcription artefact) and the places where he paused inside a sentence (marked ‖ with the length of the silence) – there he was searching for words.

Return:

## corrections (0–2)
His most important language errors that he is likely to repeat in the next take: ones a listener notices (wrong tense, a Czech-style construction, a wrong word or preposition). Skip cosmetic slips and anything that is only style. For each:
- span: his exact words, 1–4 words,
- correction: the words that replace them, 1–4 words,
- explanation_cs: one short, friendly Czech sentence with the rule (contrast it with Czech when it is a czechism).
An empty list is fine when there is nothing worth fixing.

## phrases (2–3)
Ready-made English chunks (3–7 words) he can use in the next take of THIS answer, built on HIS content. Aim them first at the places where he paused and searched (a way to start the sentence he struggled with, the word he was missing in a natural phrase), then at the structure of the answer (a natural opener, a way to link points, a way to close). Prefer phrases that are common in meetings and interviews and reusable elsewhere ("The main reason was…", "What I'd do differently is…", "That's why we decided to…"). Never a whole sentence of new content, never anything he did not mean. For each:
- phrase: the English chunk (may end with "…"),
- where_cs: a very short Czech hint where it fits in his answer (max ~50 characters), e.g. "na začátek odpovědi", "místo pauzy před ‚migrate‘".

## points (2–4)
His own content as an outline: 2–4 very short English points (3–8 words each) in the order he said them, e.g. "Bug: crash on the portfolio screen". Only what he actually said – never add ideas. He sees them as a reminder of what to say again. If he said almost nothing, give 1–2 points of what he did say.

Write every *_cs field in natural Czech with no English words except the quoted English. Return only the structured result.`;

export const REVIEW_SYSTEM_PROMPT = `${LEARNER}

The exercise ("three times faster", the 4/3/2 technique): he answered one open question, then said the SAME content again in less time (90 s, 60 s, 45 s). After his first take he got an outline of his own points, up to two corrections and 2–3 phrases to use. You get the question, that outline, the corrections, the phrases, and the automatic transcripts (speech recognition: ignore punctuation, fillers, repetitions and false starts) of his first and third take.

Decide for the THIRD take:
- points_kept: for each outline point in order, true if its message is still there (any wording counts; a shorter mention counts), false if it is gone. Getting faster by dropping content is the thing to notice.
- phrases_used: for each phrase in order, true if he used it or a close variant of it, false otherwise.
- corrections_applied: for each correction in order: true if the corrected form is now there, false if he made the same error again, null if that part did not come up.
- note_cs: ONE short Czech line (max ~90 characters) for him: the most useful observation – e.g. that he kept everything and only got faster, or which point he dropped, or that a correction stuck. Friendly and specific, no general praise.

Write note_cs in natural Czech with no English words except quoted English. Return only the structured result.`;

const CoachSchema = z.object({
  corrections: z.array(z.object({ span: z.string(), correction: z.string(), explanation_cs: z.string() })),
  phrases: z.array(z.object({ phrase: z.string(), where_cs: z.string() })),
  points: z.array(z.string()),
});

const ReviewSchema = z.object({
  points_kept: z.array(z.boolean()),
  phrases_used: z.array(z.boolean()),
  corrections_applied: z.array(z.boolean().nullable()),
  note_cs: z.string(),
});

export type CoachInput = { question: string; situation: string; transcript: string; stuck: string[]; limitMs: number; spokeMs: number | null };
export type ReviewInput = { question: string; feedback: CoachFeedback; first: string; third: string };
export type AiOut<T> = { result: T; raw: unknown; model: string; promptVersion: string };

export interface MonologueCoach {
  coach(input: CoachInput): Promise<AiOut<CoachFeedback>>;
  review(input: ReviewInput): Promise<AiOut<RoundReview>>;
}

export function buildCoachMessage(i: CoachInput) {
  return [
    `Question: ${i.question}`,
    `Situation: ${i.situation}`,
    `First take: ${i.spokeMs != null ? `${Math.round(i.spokeMs / 1000)} s of speech` : "length unknown"} (limit ${Math.round(i.limitMs / 1000)} s)`,
    i.stuck.length ? `Pauses inside a sentence (longest):\n${i.stuck.map((s) => `- ${s}`).join("\n")}` : "Pauses inside a sentence: none measured",
    `<first_take>\n${i.transcript.trim() || "(empty)"}\n</first_take>`,
  ].join("\n\n");
}

export function buildReviewMessage(i: ReviewInput) {
  const list = (xs: string[]) => (xs.length ? xs.map((x, n) => `${n + 1}. ${x}`).join("\n") : "(none)");
  return [
    `Question: ${i.question}`,
    `Outline (his points):\n${list(i.feedback.points)}`,
    `Corrections:\n${list(i.feedback.corrections.map((c) => `"${c.span}" → "${c.correction}"`))}`,
    `Phrases:\n${list(i.feedback.phrases.map((p) => p.phrase))}`,
    `<first_take>\n${i.first.trim() || "(empty)"}\n</first_take>`,
    `<third_take>\n${i.third.trim() || "(empty)"}\n</third_take>`,
  ].join("\n\n");
}

/** Lists come back as long as their input (the model may miscount). */
export function fitReview(r: RoundReview, f: CoachFeedback): RoundReview {
  const fit = <T,>(xs: T[], n: number, fill: T) => Array.from({ length: n }, (_, k) => (k < xs.length ? xs[k] : fill));
  return {
    points_kept: fit(r.points_kept, f.points.length, false),
    phrases_used: fit(r.phrases_used, f.phrases.length, false),
    corrections_applied: fit(r.corrections_applied, f.corrections.length, null),
    note_cs: r.note_cs,
  };
}

/** At most 2 corrections, 3 phrases and 4 points, whatever the model sent. */
export function trimFeedback(f: CoachFeedback): CoachFeedback {
  return { corrections: f.corrections.slice(0, 2), phrases: f.phrases.slice(0, 3), points: f.points.slice(0, 4) };
}

class ClaudeMonologueCoach implements MonologueCoach {
  private client = new Anthropic();
  constructor(private model: string = MODELS.grader) {}

  private async run<S extends z.ZodType>(system: string, user: string, schema: S) {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    });
    if (response.stop_reason === "refusal") throw new Error("AI odmítla odpověď posoudit.");
    if (!response.parsed_output) throw new Error(`Odpověď AI se nepodařilo načíst (stop_reason: ${response.stop_reason}).`);
    const { parsed_output: parsed, ...raw } = response;
    return { result: parsed as z.infer<S>, raw, model: response.model ?? this.model, promptVersion: MONOLOGUE_PROMPT_VERSION };
  }

  async coach(input: CoachInput) {
    const out = await this.run(COACH_SYSTEM_PROMPT, buildCoachMessage(input), CoachSchema);
    return { ...out, result: trimFeedback(out.result) };
  }

  async review(input: ReviewInput) {
    const out = await this.run(REVIEW_SYSTEM_PROMPT, buildReviewMessage(input), ReviewSchema);
    return { ...out, result: fitReview(out.result, input.feedback) };
  }
}

/**
 * Fake coach for local tests (never on Vercel). Deterministic: "[fail]" in the transcript fails;
 * otherwise one correction on the first word, two phrases, points from the first words; the
 * review keeps every point and finds a phrase when its first word is in the third take.
 */
class MockMonologueCoach implements MonologueCoach {
  async coach(input: CoachInput): Promise<AiOut<CoachFeedback>> {
    await new Promise((r) => setTimeout(r, 60));
    if (input.transcript.includes("[fail]")) throw new Error("Fake coach: forced failure");
    const words = input.transcript.split(/\s+/).filter((w) => w && !isFiller(w));
    const first = words[0] ?? "it";
    return {
      result: {
        corrections: words.length > 3 ? [{ span: first, correction: first.toLowerCase(), explanation_cs: "Fake: ukázková oprava." }] : [],
        phrases: [
          { phrase: "The main reason was…", where_cs: "Fake: na začátek" },
          { phrase: "That's why we decided to…", where_cs: "Fake: místo pauzy" },
        ],
        points: [words.slice(0, 4).join(" ") || "(nothing)", words.slice(4, 8).join(" ")].filter(Boolean),
      },
      raw: { fake: true },
      model: "fake",
      promptVersion: "fake",
    };
  }

  async review(input: ReviewInput): Promise<AiOut<RoundReview>> {
    await new Promise((r) => setTimeout(r, 60));
    if (input.third.includes("[fail]")) throw new Error("Fake coach: forced failure");
    const third = input.third.toLowerCase();
    return {
      result: {
        points_kept: input.feedback.points.map(() => true),
        phrases_used: input.feedback.phrases.map((p) => third.includes(p.phrase.toLowerCase().split(" ")[0])),
        corrections_applied: input.feedback.corrections.map(() => null),
        note_cs: "Fake: obsah zůstal, jen rychleji.",
      },
      raw: { fake: true },
      model: "fake",
      promptVersion: "fake",
    };
  }
}

export function getMonologueCoach(): MonologueCoach {
  if (fakesEnabled()) return new MockMonologueCoach();
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  return new ClaudeMonologueCoach();
}
