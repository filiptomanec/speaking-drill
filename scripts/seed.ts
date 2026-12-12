/**
 * Inserts the hand-written seed items (content/seed.json) that are not there yet, and
 * brings the reference answers of existing seed items up to date (matched by prompt).
 * Attempts keep their own stored grade, so editing a reference never rewrites history.
 */
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";

type SeedItem = typeof schema.items.$inferInsert;

async function main() {
  const items = JSON.parse(readFileSync("content/seed.json", "utf8")) as SeedItem[];
  const existing = await db
    .select({ id: schema.items.id, prompt: schema.items.prompt, reference_answers: schema.items.reference_answers })
    .from(schema.items)
    .where(eq(schema.items.source, "seed"));
  const byPrompt = new Map(existing.map((r) => [r.prompt, r]));
  const rows = items.filter((i) => !byPrompt.has(i.prompt)).map((i) => ({ ...i, source: "seed" }));
  if (rows.length) await db.insert(schema.items).values(rows);
  let updated = 0;
  for (const i of items) {
    const row = byPrompt.get(i.prompt);
    if (!row || JSON.stringify(row.reference_answers) === JSON.stringify(i.reference_answers)) continue;
    await db
      .update(schema.items)
      .set({ reference_answers: i.reference_answers })
      .where(and(eq(schema.items.id, row.id), eq(schema.items.source, "seed")));
    updated++;
  }
  console.log(`seed: inserted ${rows.length}, updated references of ${updated}, already present ${byPrompt.size}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
