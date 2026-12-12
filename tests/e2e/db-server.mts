// Test database for E2E: PGlite (in memory) with the real migrations, the 20 seed items and
// fixture history, served over the Postgres wire protocol. Never touches Neon.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "../../src/db/schema";
import { FIXTURE_ATTEMPTS, FOCUS_FIXTURE, FOCUS_WEEKS_AGO, wednesdayOf } from "./fixture-data";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.E2E_DB_PORT ?? 54329);

const client = await PGlite.create();
const db = drizzle({ client, schema });
await migrate(db, { migrationsFolder: path.join(here, "../../drizzle") });

const seed = JSON.parse(readFileSync(path.join(here, "../../content/seed.json"), "utf8")) as (typeof schema.items.$inferInsert)[];
const items = await db.insert(schema.items).values(seed.map((i) => ({ ...i, source: "seed" }))).returning();

// History lives on separate fixture items so it never puts real seed items into the review queue.
const fixtureItems = await db
  .insert(schema.items)
  .values(
    FIXTURE_ATTEMPTS.map((a, i) => ({
      ...seed.find((s) => s.mode === a.mode)!,
      prompt: `Fixture ${i}`,
      source: "fixture",
      active: false,
    })),
  )
  .returning();

for (const [i, a] of FIXTURE_ATTEMPTS.entries()) {
  const at = wednesdayOf(a.weeksAgo);
  const [s] = await db.insert(schema.sessions).values({ mode: a.mode, input_mode: a.input_mode, planned_minutes: 5, started_at: at, ended_at: at }).returning();
  const base = items.find((x) => x.mode === a.mode)!;
  await db.insert(schema.attempts).values({
    session_id: s.id,
    item_id: fixtureItems[i].id,
    mode: a.mode,
    input_mode: a.input_mode,
    is_new_item: true,
    response_text: "fixture",
    first_word_latency_ms: a.first_word_latency_ms,
    ms_per_reference_word: a.ms_per_reference_word,
    words_per_minute: a.words_per_minute,
    passed: a.passed,
    on_time: a.on_time,
    meaning: a.passed ? "full" : "wrong",
    grader_model: "fixture",
    grade: {
      meaning: a.passed ? "full" : "wrong",
      meaning_note_cs: "",
      errors: a.errors.map((category) => ({ span: "x", category, severity: "noticeable" as const, correction: "y", explanation_cs: "" })),
      naturalness: "natural",
      target_sentence: base.reference_answers[0],
      natural_idiomatic: base.reference_answers[0],
      phrase_to_remember: { phrase: "", explanation_cs: "" },
      avoided_hard_part: false,
      avoided_note_cs: "",
    },
    created_at: at,
  });
}

// "Na co se zaměřit" history (see fixture-data.ts).
for (const [i, [seedIndex, passed, errors, usedPhrase]] of FOCUS_FIXTURE.entries()) {
  const when = new Date(wednesdayOf(FOCUS_WEEKS_AGO).getTime() - 3600000 + i * 60000);
  const item = items[seedIndex];
  const [s] = await db.insert(schema.sessions).values({ mode: item.mode, input_mode: "voice", planned_minutes: 5, started_at: when, ended_at: when }).returning();
  await db.insert(schema.attempts).values({
    session_id: s.id,
    item_id: item.id,
    mode: item.mode,
    input_mode: "voice",
    is_new_item: false, // keeps the weekly "new sentences" numbers of the other fixtures as they are
    response_text: usedPhrase ? `So ${item.target_phrase} then.` : "Something else entirely.",
    passed,
    on_time: passed,
    meaning: passed ? "full" : "wrong",
    grader_model: "fixture",
    grade: {
      meaning: passed ? "full" : "wrong",
      meaning_note_cs: "",
      errors: errors.map((e) => ({ ...e, explanation_cs: `Vysvětlení: ${e.correction}.` })),
      naturalness: "natural",
      target_sentence: item.reference_answers[0],
      natural_idiomatic: item.reference_answers[0],
      phrase_to_remember: { phrase: "", explanation_cs: "" },
      avoided_hard_part: false,
      avoided_note_cs: "",
    },
    created_at: when,
  });
}

const server = new PGLiteSocketServer({ db: client, port, host: "127.0.0.1", maxConnections: 64 });
await server.start();
console.log(`E2E database ready on 127.0.0.1:${port} (${items.length} items, ${FIXTURE_ATTEMPTS.length} fixture attempts)`);

const stop = async () => {
  await server.stop();
  await client.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
