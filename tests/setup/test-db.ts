// In-process Postgres (PGlite) with the real migrations: tests never touch Neon.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "../../src/db/schema";

const here = path.dirname(fileURLToPath(import.meta.url));

export type SeedItem = typeof schema.items.$inferInsert;

export function seedItems(): SeedItem[] {
  return JSON.parse(readFileSync(path.join(here, "../../content/seed.json"), "utf8")) as SeedItem[];
}

export async function createTestDb(opts: { seed?: boolean } = {}) {
  const client = await PGlite.create();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: path.join(here, "../../drizzle") });
  if (opts.seed !== false) await db.insert(schema.items).values(seedItems().map((i) => ({ ...i, source: "seed" })));
  return { client, db };
}
