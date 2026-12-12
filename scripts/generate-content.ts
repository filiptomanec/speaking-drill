/**
 * Generates drill items with Claude through the Message Batches API and stores
 * them in Supabase.
 *
 *   pnpm content:generate                # ~300 items in 5 rounds
 *   pnpm content:generate --total 60 --rounds 2
 *   pnpm content:generate --dry-run      # prints one prompt, calls nothing
 *
 * Variety is controlled by code: each request gets one cell of the matrix
 * situation × communicative function × grammar target × level, plus recent
 * sentences from the same situation to avoid. Rounds run one after another so
 * later rounds can avoid what earlier rounds produced.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { createClient } from "@supabase/supabase-js";
import { appendFileSync, mkdirSync } from "node:fs";
import { z } from "zod";
import { CONTENT_PROMPT_VERSION, MODELS } from "../src/lib/config";
import { DOMAIN_PROFILE, FUNCTIONS, GRAMMAR_TARGETS, LEVEL_GUIDE, SITUATIONS } from "./content-profile";

const args = process.argv.slice(2);
const argValue = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const TOTAL = argValue("total", 300);
const ROUNDS = argValue("rounds", 5);
const DRY = args.includes("--dry-run");
const TRANSLATION_SHARE = 0.6;

const ItemSchema = z.object({
  prompt: z.string(),
  context: z.string(),
  meaning_units: z.array(z.object({ type: z.string(), value: z.string() })),
  reference_answers: z.array(z.string()),
  target_phrase: z.string(),
  tags: z.array(z.string()),
});
type GeneratedItem = z.infer<typeof ItemSchema>;
const format = zodOutputFormat(ItemSchema);

type Cell = {
  mode: "quick_answer" | "translation";
  situation: (typeof SITUATIONS)[number];
  fn: (typeof FUNCTIONS)[number];
  grammar: string;
  level: number;
};

const pick = <T,>(arr: readonly T[]) => arr[Math.floor(Math.random() * arr.length)];

function drawCells(n: number, usedKeys: Map<string, number>): Cell[] {
  const cells: Cell[] = [];
  const levelWeights = [1, 2, 2, 3, 3, 3, 4, 4, 5];
  for (let i = 0; i < n; i++) {
    let best: Cell | null = null;
    let bestScore = Infinity;
    // Sample a few candidates and keep the least used combination.
    for (let t = 0; t < 8; t++) {
      const mode = Math.random() < TRANSLATION_SHARE ? "translation" : "quick_answer";
      const situation =
        mode === "quick_answer" && Math.random() < 0.35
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

const SYSTEM = `You write practice items for a personal English speaking-drill app.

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

function userPrompt(cell: Cell, avoid: string[]) {
  return [
    `Exercise type: ${cell.mode}`,
    `Situation: ${cell.situation.label}`,
    `Communicative function: ${cell.fn.label}`,
    `Grammar target: ${cell.grammar}`,
    `Level: ${cell.level}`,
    avoid.length ? `Avoid (already used):\n${avoid.map((s) => `- ${s}`).join("\n")}` : "Avoid: (nothing yet)",
  ].join("\n");
}

async function main() {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });
  const { data: existing, error } = await supabase.from("items").select("prompt, situation, mode");
  if (error) throw error;
  const recentBySituation = new Map<string, string[]>();
  const remember = (situation: string, mode: string, prompt: string) => {
    const k = `${mode}|${situation}`;
    const list = recentBySituation.get(k) ?? [];
    list.push(prompt);
    recentBySituation.set(k, list.slice(-25));
  };
  for (const r of existing ?? []) remember(r.situation, r.mode, r.prompt);

  const usedKeys = new Map<string, number>();
  const perRound = Math.ceil(TOTAL / ROUNDS);
  const client = new Anthropic();
  mkdirSync("content", { recursive: true });
  let inserted = 0;

  for (let round = 1; round <= ROUNDS && inserted < TOTAL; round++) {
    const n = Math.min(perRound, TOTAL - inserted);
    const cells = drawCells(n, usedKeys);
    const requests = cells.map((cell, i) => ({
      custom_id: `r${round}-${i}`,
      params: {
        model: MODELS.contentGenerator,
        max_tokens: 4000,
        system: [{ type: "text" as const, text: SYSTEM, cache_control: { type: "ephemeral" as const } }],
        messages: [
          {
            role: "user" as const,
            content: userPrompt(cell, recentBySituation.get(`${cell.mode}|${cell.situation.key}`) ?? []),
          },
        ],
        output_config: { effort: "medium" as const, format: { type: format.type, schema: format.schema } },
      },
    }));

    if (DRY) {
      console.log(SYSTEM, "\n---\n", requests[0].params.messages[0].content);
      return;
    }

    console.log(`Round ${round}/${ROUNDS}: submitting ${requests.length} requests…`);
    const batch = await client.messages.batches.create({ requests });
    let status = batch;
    while (status.processing_status !== "ended") {
      await new Promise((r) => setTimeout(r, 20_000));
      status = await client.messages.batches.retrieve(batch.id);
      console.log(`  ${status.processing_status}: ${JSON.stringify(status.request_counts)}`);
    }

    const rows: Record<string, unknown>[] = [];
    for await (const result of await client.messages.batches.results(batch.id)) {
      const idx = Number(result.custom_id.split("-")[1]);
      const cell = cells[idx];
      if (result.result.type !== "succeeded") {
        console.warn(`  ${result.custom_id}: ${result.result.type}`);
        continue;
      }
      const msg = result.result.message;
      if (msg.stop_reason === "refusal") {
        console.warn(`  ${result.custom_id}: refusal`);
        continue;
      }
      const text = msg.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") continue;
      let item: GeneratedItem;
      try {
        item = format.parse(text.text);
      } catch (e) {
        console.warn(`  ${result.custom_id}: parse failed`, e);
        continue;
      }
      if (item.reference_answers.length < 2) continue;
      remember(cell.situation.key, cell.mode, item.prompt);
      const row = {
        mode: cell.mode,
        prompt: item.prompt.trim(),
        context: item.context.trim(),
        situation: cell.situation.key,
        communicative_function: cell.fn.key,
        grammar_target: cell.grammar,
        level: cell.level,
        meaning_units: item.meaning_units,
        reference_answers: item.reference_answers.slice(0, 3),
        target_phrase: item.target_phrase,
        tags: item.tags,
        source: "generated",
        generator_model: msg.model,
        generator_prompt_version: CONTENT_PROMPT_VERSION,
      };
      rows.push(row);
      appendFileSync("content/generated.jsonl", JSON.stringify(row) + "\n");
    }
    if (rows.length) {
      const { error: insErr } = await supabase.from("items").insert(rows);
      if (insErr) throw insErr;
    }
    inserted += rows.length;
    console.log(`  inserted ${rows.length} (total ${inserted})`);
  }
  console.log(`Done: ${inserted} items.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
