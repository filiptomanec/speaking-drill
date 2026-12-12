/**
 * Generates drill items with Claude through the Message Batches API and stores
 * them in the database (Neon).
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
import { appendFileSync, mkdirSync } from "node:fs";
import { MODELS } from "../src/lib/config";
import { drawCells, format, type GeneratedItem, requestParams, SYSTEM, toItemRow } from "./content-lib";
import { db, schema } from "./db";

const args = process.argv.slice(2);
const argValue = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const TOTAL = argValue("total", 300);
const ROUNDS = argValue("rounds", 5);
const DRY = args.includes("--dry-run");

async function main() {
  const existing = await db
    .select({ prompt: schema.items.prompt, situation: schema.items.situation, mode: schema.items.mode })
    .from(schema.items);
  const recentBySituation = new Map<string, string[]>();
  const remember = (situation: string, mode: string, prompt: string) => {
    const k = `${mode}|${situation}`;
    const list = recentBySituation.get(k) ?? [];
    list.push(prompt);
    recentBySituation.set(k, list.slice(-25));
  };
  for (const r of existing) remember(r.situation, r.mode, r.prompt);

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
      params: requestParams(cell, recentBySituation.get(`${cell.mode}|${cell.situation.key}`) ?? [], MODELS.contentGenerator),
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

    const rows: (typeof schema.items.$inferInsert)[] = [];
    for await (const result of await client.messages.batches.results(batch.id)) {
      const idx = Number(result.custom_id.split("-")[1]);
      const cell = cells[idx];
      if (result.result.type !== "succeeded") {
        console.warn(`  ${result.custom_id}: ${result.result.type}`);
        continue;
      }
      const msg = result.result.message;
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
      const row = toItemRow(cell, item, msg.model);
      if (!row) continue;
      remember(cell.situation.key, cell.mode, row.prompt);
      rows.push(row);
      appendFileSync("content/generated.jsonl", JSON.stringify(row) + "\n");
    }
    if (rows.length) {
      await db.insert(schema.items).values(rows);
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
