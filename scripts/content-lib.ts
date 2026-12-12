// Pure parts of the content generator (no API, no database), shared with tests.
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { CONTENT_PROMPT_VERSION } from "../src/lib/config";
import { DOMAIN_PROFILE, FUNCTIONS, GRAMMAR_TARGETS, LEVEL_GUIDE, SITUATIONS } from "./content-profile";

export const TRANSLATION_SHARE = 0.6;

export const ItemSchema = z.object({
  prompt: z.string(),
  context: z.string(),
  meaning_units: z.array(z.object({ type: z.string(), value: z.string() })),
  reference_answers: z.array(z.string()),
  target_phrase: z.string(),
  tags: z.array(z.string()),
});
export type GeneratedItem = z.infer<typeof ItemSchema>;
export const format = zodOutputFormat(ItemSchema);

export type Cell = {
  mode: "quick_answer" | "translation";
  situation: (typeof SITUATIONS)[number];
  fn: (typeof FUNCTIONS)[number];
  grammar: string;
  level: number;
};


export function drawCells(n: number, usedKeys: Map<string, number>, random: () => number = Math.random): Cell[] {
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(random() * arr.length)];
  const cells: Cell[] = [];
  const levelWeights = [1, 2, 2, 3, 3, 3, 4, 4, 5];
  for (let i = 0; i < n; i++) {
    let best: Cell | null = null;
    let bestScore = Infinity;
    // Sample a few candidates and keep the least used combination.
    for (let t = 0; t < 8; t++) {
      const mode = random() < TRANSLATION_SHARE ? "translation" : "quick_answer";
      const situation =
        mode === "quick_answer" && random() < 0.35
          ? SITUATIONS.find((s) => s.key === "interview")!
          : pick(SITUATIONS);
      const cell: Cell = {
        mode,
        situation,
        fn: pick(FUNCTIONS),
        grammar: pick(GRAMMAR_TARGETS),
        level: pick(levelWeights),
      };
      const score =
        (usedKeys.get(`${cell.mode}|${cell.situation.key}`) ?? 0) * 3 +
        (usedKeys.get(`${cell.mode}|${cell.situation.key}|${cell.fn.key}`) ?? 0) * 2 +
        (usedKeys.get(`g|${cell.grammar}`) ?? 0);
      if (score < bestScore) {
        bestScore = score;
        best = cell;
      }
    }
    const c = best!;
    for (const k of [`${c.mode}|${c.situation.key}`, `${c.mode}|${c.situation.key}|${c.fn.key}`, `g|${c.grammar}`]) {
      usedKeys.set(k, (usedKeys.get(k) ?? 0) + 1);
    }
    cells.push(c);
  }
  return cells;
}

export const SYSTEM = `You write practice items for a personal English speaking-drill app.

${DOMAIN_PROFILE}

You write exactly ONE item per request, for the exercise type, situation, communicative function, grammar target and level you are given.

${LEVEL_GUIDE}

Exercise type "translation":
- "prompt": ONE natural SPOKEN Czech sentence the learner might really say in that situation – colloquial but not slangy, the way Czech developers talk (anglicisms like "mergnout", "deploy", "PR", "bug", "release" are fine where natural). It must not read like a translation from English.
- "context": one short Czech line: who he is talking to and why (e.g. "Na standupu, mluvíš k týmu.").
- "meaning_units": the units a correct translation must keep, each {type, value} with type one of who, what, when, negation, modality, politeness, condition, quantity, other; value in English.
- "reference_answers": 2–3 natural English translations that differ in wording (one simple, one more idiomatic). They are examples, not an answer key.

Exercise type "quick_answer":
- "prompt": ONE English question a colleague, manager or interviewer would ask him in that situation, answerable from his experience in 20–40 seconds without preparation.
- "context": one short Czech line describing who asks and why.
- "meaning_units": 2–4 points a good answer could touch, each {type: "point", value} in English.
- "reference_answers": 2 short example answers in first person (3–5 sentences each), natural spoken English at the given level, plausible for his profile (generic, no real company names).

Both types:
- "target_phrase": the one chunk (2–6 English words) worth learning from this item, practising the grammar target where possible.
- "tags": 2–4 short lowercase English tags (topic, grammar).
- Keep it realistic and specific to frontend / mobile development work, varied in topic (testing, releases, performance, accessibility, design system, API contracts, onboarding, deadlines, mentoring, tooling, AI tools…).
- Do not repeat or closely paraphrase any of the sentences listed under "Avoid".`;

export function userPrompt(cell: Cell, avoid: string[]) {
  return [
    `Exercise type: ${cell.mode}`,
    `Situation: ${cell.situation.label}`,
    `Communicative function: ${cell.fn.label}`,
    `Grammar target: ${cell.grammar}`,
    `Level: ${cell.level}`,
    avoid.length ? `Avoid (already used):\n${avoid.map((s) => `- ${s}`).join("\n")}` : "Avoid: (nothing yet)",
  ].join("\n");
}


/** Validates one generated item and turns it into a DB row; null when it is unusable. */
export function toItemRow(cell: Cell, item: GeneratedItem, model: string) {
  const prompt = item.prompt.trim();
  const refs = item.reference_answers.map((r) => r.trim()).filter(Boolean);
  if (!prompt || refs.length < 2) return null;
  return {
    mode: cell.mode,
    prompt,
    context: item.context.trim(),
    situation: cell.situation.key,
    communicative_function: cell.fn.key,
    grammar_target: cell.grammar,
    level: cell.level,
    meaning_units: item.meaning_units,
    reference_answers: refs.slice(0, 3),
    target_phrase: item.target_phrase.trim(),
    tags: item.tags,
    source: "generated",
    generator_model: model,
    generator_prompt_version: CONTENT_PROMPT_VERSION,
  };
}

/** Messages API parameters for one generation request (used by the batch run and the live test). */
export function requestParams(cell: Cell, recent: string[], model: string) {
  return {
    model,
    // Opus 5.5 always thinks (effort medium); the budget covers thinking + the JSON, or the
    // output is cut off mid-object (stop_reason "max_tokens").
    max_tokens: 16000,
    system: [{ type: "text" as const, text: SYSTEM, cache_control: { type: "ephemeral" as const } }],
    messages: [{ role: "user" as const, content: userPrompt(cell, recent) }],
    output_config: { effort: "medium" as const, format: { type: format.type, schema: format.schema } },
  };
}
