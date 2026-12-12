/** Inserts the hand-written seed items (content/seed.json) if they are not there yet. */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

async function main() {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });
  const items = JSON.parse(readFileSync("content/seed.json", "utf8")) as { prompt: string }[];
  const { data: existing } = await supabase.from("items").select("prompt").eq("source", "seed");
  const have = new Set((existing ?? []).map((r) => r.prompt));
  const rows = items.filter((i) => !have.has(i.prompt)).map((i) => ({ ...i, source: "seed" }));
  if (rows.length) {
    const { error } = await supabase.from("items").insert(rows);
    if (error) throw error;
  }
  console.log(`seed: inserted ${rows.length}, already present ${have.size}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
