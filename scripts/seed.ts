/** Inserts the hand-written seed items (content/seed.json) if they are not there yet. */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, schema } from "./db";

type SeedItem = typeof schema.items.$inferInsert;

async function main() {
  const items = JSON.parse(readFileSync("content/seed.json", "utf8")) as SeedItem[];
  const existing = await db.select({ prompt: schema.items.prompt }).from(schema.items).where(eq(schema.items.source, "seed"));
  const have = new Set(existing.map((r) => r.prompt));
  const rows = items.filter((i) => !have.has(i.prompt)).map((i) => ({ ...i, source: "seed" }));
  if (rows.length) await db.insert(schema.items).values(rows);
  console.log(`seed: inserted ${rows.length}, already present ${have.size}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
