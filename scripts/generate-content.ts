/**
 * Generates drill items with Claude through the Message Batches API and stores
 * them in the database (Neon).
 *
 *   pnpm content:generate                # ~100 items in 3 rounds, levels 1–3
 *   pnpm content:generate --total 60 --rounds 2
 *   pnpm content:generate --dry-run      # prints one prompt, calls nothing
 *   pnpm content:generate --max-usd 2    # stops before a round that could pass the budget (default 10)
 *   pnpm content:generate --levels 1:5,2:4,3:1          # share of each level (the default)
 *   pnpm content:generate --situations interview,call   # only these situations (to fill gaps)
 *   pnpm content:generate --inactive     # store the items switched off, to be read before they are served
 *
 * Variety is controlled by code: each request gets one cell of the matrix
 * situation × topic × communicative function × level, the sentences already used
 * in that situation and the target phrases already taken. Rounds run one after
 * another so later rounds can avoid what earlier rounds produced.
 *
 * Quality is controlled by code as well: `checkItem` counts words against the hard
 * limits of the level, checks that the target phrase is word for word in a reference
 * answer, and rejects banned patterns and near-duplicates. Rejected items are
 * reported with the reason and never reach the database.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync, mkdirSync } from "node:fs";
import { MODELS } from "../src/lib/config";
import { checkItem, drawCells, emptyKnown, format, type GeneratedItem, remember, requestParams, SYSTEM, toItemRow } from "./content-lib";
import { LEVEL_WEIGHTS, SITUATIONS } from "./content-profile";
import { db, schema } from "./db";

const args = process.argv.slice(2);
const textArg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const argValue = (name: string, def: number) => Number(textArg(name) ?? def);
const TOTAL = argValue("total", 100);
const ROUNDS = argValue("rounds", 3);
const DRY = args.includes("--dry-run");
const INACTIVE = args.includes("--inactive");
const MAX_USD = argValue("max-usd", 10);
// "1:5,2:4,3:1" gives { 1: 5, 2: 4, 3: 1 }; a bare "1,2" gives every listed level the same share.
const LEVELS = textArg("levels")
  ? Object.fromEntries(
      textArg("levels")!
        .split(",")
        .map((p) => p.split(":"))
        .map(([l, w]) => [Number(l), Number(w ?? 1)]),
    )
  : LEVEL_WEIGHTS;
const ONLY = textArg("situations")
  ?.split(",")
  .map((s) => s.trim());

// Batch prices (50 % of the standard rate), USD per million tokens. Cache writes 1.25 x input.
const BATCH_PRICE = { input: 2, output: 10, cacheRead: 0.1 };
// Used for the budget check until the first round shows the real cost per request.
const ASSUMED_USD_PER_REQUEST = 0.015;
type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
const usd = (u: Usage) =>
  (u.input_tokens * BATCH_PRICE.input +
    (u.cache_creation_input_tokens ?? 0) * BATCH_PRICE.input * 1.25 +
    (u.cache_read_input_tokens ?? 0) * BATCH_PRICE.cacheRead +
    u.output_tokens * BATCH_PRICE.output) /
  1e6;

async function main() {
  const existing = await db
    .select({
      prompt: schema.items.prompt,
      situation: schema.items.situation,
      mode: schema.items.mode,
      reference_answers: schema.items.reference_answers,
      target_phrase: schema.items.target_phrase,
      tags: schema.items.tags,
    })
    .from(schema.items);

  // What the set already holds: every sentence and target phrase (for the duplicate checks),
  // the prompts of each situation (shown to the model) and the topics already covered.
  const known = emptyKnown();
  const usedBySituation = new Map<string, string[]>();
  const phrasesBySituation = new Map<string, string[]>();
  const usedKeys = new Map<string, number>();
  const topicKeys = new Set(SITUATIONS.flatMap((s) => s.topics.map((t) => t.key)));
  const note = (row: { mode: string; situation: string; prompt: string; reference_answers: string[]; target_phrase: string }) => {
    remember(known, row);
    const k = `${row.mode}|${row.situation}`;
    usedBySituation.set(k, [...(usedBySituation.get(k) ?? []), row.prompt].slice(-60));
    if (row.target_phrase) {
      phrasesBySituation.set(row.situation, [...(phrasesBySituation.get(row.situation) ?? []), row.target_phrase].slice(-60));
    }
  };
  for (const r of existing) {
    note(r);
    const topic = r.tags.find((t) => topicKeys.has(t));
    if (topic) {
      usedKeys.set(`t|${topic}`, (usedKeys.get(`t|${topic}`) ?? 0) + 1);
      usedKeys.set(`t|${topic}|${r.mode}`, (usedKeys.get(`t|${topic}|${r.mode}`) ?? 0) + 1);
    }
  }

  const perRound = Math.ceil(TOTAL / ROUNDS);
  const client = new Anthropic();
  mkdirSync("content", { recursive: true });
  let inserted = 0;
  let spent = 0;
  let requested = 0;
  const rejected = new Map<string, number>();

  for (let round = 1; round <= ROUNDS && inserted < TOTAL; round++) {
    const n = Math.min(perRound, TOTAL - inserted);
    // Stop before a round whose expected cost (from the rounds so far, with headroom) would pass the budget.
    const perRequest = requested ? spent / requested : ASSUMED_USD_PER_REQUEST;
    if (!DRY && spent + perRequest * n * 1.5 > MAX_USD) {
      console.warn(`Stopping before round ${round}: spent $${spent.toFixed(2)}, next round about $${(perRequest * n).toFixed(2)}, budget $${MAX_USD}.`);
      break;
    }
    const cells = drawCells(n, usedKeys, Math.random, { levels: LEVELS, situations: ONLY });
    const requests = cells.map((cell, i) => ({
      custom_id: `r${round}-${i}`,
      params: requestParams(
        cell,
        usedBySituation.get(`${cell.mode}|${cell.situation.key}`) ?? [],
        MODELS.contentGenerator,
        phrasesBySituation.get(cell.situation.key) ?? [],
      ),
    }));

    if (DRY) {
      console.log(SYSTEM, "\n---\n", requests[0].params.messages[0].content);
      const count = (key: (c: (typeof cells)[number]) => string) => {
        const m = new Map<string, number>();
        for (const c of cells) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
        return Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
      };
      console.log("\n--- one round would draw ---");
      console.log("situations:", count((c) => c.situation.key));
      console.log("functions:", count((c) => c.fn.key));
      console.log("levels:", count((c) => `${c.mode} L${c.level}`));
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

    const rows: (typeof schema.items.$inferInsert)[] = [];
    let roundUsd = 0;
    const tokens = { input: 0, output: 0 };
    for await (const result of await client.messages.batches.results(batch.id)) {
      const idx = Number(result.custom_id.split("-")[1]);
      const cell = cells[idx];
      if (result.result.type !== "succeeded") {
        console.warn(`  ${result.custom_id}: ${result.result.type}`);
        continue;
      }
      const msg = result.result.message;
      roundUsd += usd(msg.usage);
      tokens.input += msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
      tokens.output += msg.usage.output_tokens;
      if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") {
        console.warn(`  ${result.custom_id}: ${msg.stop_reason}`);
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
      // Results of one batch are checked one after another, so two items of the same round
      // cannot both use the same sentence or target phrase.
      const problems = checkItem(cell, item, known);
      if (problems.length) {
        console.warn(`  ${result.custom_id} rejected [${cell.mode} · ${cell.topic.key} · L${cell.level}] ${item.prompt}\n      ${problems.join("; ")}`);
        for (const p of problems) {
          const kind = p.replace(/\d+/g, "N");
          rejected.set(kind, (rejected.get(kind) ?? 0) + 1);
        }
        continue;
      }
      const row = toItemRow(cell, item, msg.model, known);
      if (!row) continue;
      note(row);
      rows.push(INACTIVE ? { ...row, active: false } : row);
      appendFileSync("content/generated.jsonl", JSON.stringify(row) + "\n");
    }
    if (rows.length) {
      await db.insert(schema.items).values(rows);
    }
    inserted += rows.length;
    spent += roundUsd;
    requested += requests.length;
    console.log(
      `  inserted ${rows.length} of ${requests.length}${INACTIVE ? " (inactive)" : ""} (total ${inserted}); tokens in ${tokens.input} / out ${tokens.output}; ` +
        `round $${roundUsd.toFixed(3)} ($${(roundUsd / requests.length).toFixed(4)} per request), total $${spent.toFixed(2)}`,
    );
  }
  if (rejected.size) console.log("Rejected by the checks:", Object.fromEntries(rejected));
  console.log(`Done: ${inserted} items, about $${spent.toFixed(2)}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
