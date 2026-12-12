import { readFileSync } from "node:fs";
import path from "node:path";
import type { Item } from "@/lib/types";

const seed = JSON.parse(readFileSync(path.join(process.cwd(), "content/seed.json"), "utf8")) as Omit<Item, "id">[];

// Items that are not in the seed, for cases the seed does not cover. Index 100 and up.
const extra: Omit<Item, "id">[] = [
  {
    // The question points at a task he cannot see and the context does not describe it.
    ...seed[13],
    prompt: "Which part of this task is the hardest to estimate?",
    context: "Na refinementu se tě product owner ptá, kde je v odhadu největší nejistota.",
    communicative_function: "explain",
    grammar_target: "",
    target_phrase: "",
    meaning_units: [
      { type: "point", value: "name the hardest part" },
      { type: "point", value: "explain why it is less predictable" },
      { type: "point", value: "compare it with easier parts" },
    ],
    reference_answers: [
      "The API part is the hardest to estimate, because the backend isn't ready.",
      "Testing is the hardest to estimate. Bugs are less predictable than UI work.",
    ],
  },
];

/** Seed item by index in content/seed.json (100 and up: the extra items above), with a stable fake id. */
export function seedItem(i: number): Item {
  return { id: `seed-${i}`, ...(i >= 100 ? extra[i - 100] : seed[i]) } as Item;
}
