import { readFileSync } from "node:fs";
import path from "node:path";
import type { Item } from "@/lib/types";

const seed = JSON.parse(readFileSync(path.join(process.cwd(), "content/seed.json"), "utf8")) as Omit<Item, "id">[];

/** Seed item by index in content/seed.json, with a stable fake id. */
export function seedItem(i: number): Item {
  return { id: `seed-${i}`, ...seed[i] } as Item;
}
