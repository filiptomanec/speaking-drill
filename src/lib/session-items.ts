// Picks the items for one session. Pure, so it can be tested without a database.
import { SECONDS_PER_ITEM, type Mode } from "./config";
import type { Item } from "./types";

export function shuffle<T>(arr: T[], random: () => number = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Avoid two items from the same situation in a row where possible. */
export function spreadSituations<T extends { situation: string }>(items: T[]) {
  const out: T[] = [];
  const pool = [...items];
  while (pool.length) {
    const prev = out[out.length - 1]?.situation;
    const idx = pool.findIndex((i) => i.situation !== prev);
    out.push(pool.splice(idx === -1 ? 0 : idx, 1)[0]);
  }
  return out;
}

/** Items that fit in the time, plus 3 spares in case some are skipped. */
export function sessionTarget(mode: Mode, minutes: number) {
  return Math.ceil((minutes * 60) / SECONDS_PER_ITEM[mode]) + 3;
}

/**
 * - Up to half the session comes from the review queue (`due`, oldest first).
 * - The rest are items never attempted (not in `seenIds`), from the lowest available
 *   levels, mixing in the next level up.
 * - If nothing is left (everything mastered), random items are recycled.
 */
export function pickSessionItems(args: {
  due: Item[];
  all: Item[];
  seenIds: Set<string>;
  target: number;
  random?: () => number;
}) {
  const { all, seenIds, target } = args;
  const random = args.random ?? Math.random;
  const dueItems = args.due.slice(0, Math.ceil(target / 2));
  const dueIds = new Set(dueItems.map((i) => i.id));
  const fresh = all.filter((i) => !seenIds.has(i.id) && !dueIds.has(i.id));
  const byLevel = [1, 2, 3, 4, 5].flatMap((lvl) => shuffle(fresh.filter((i) => i.level === lvl), random));
  const needed = Math.max(0, target - dueItems.length);
  // Take from the lowest available levels but mix in up to one level above.
  const newItems = shuffle(byLevel.slice(0, needed * 2), random).slice(0, needed);

  let items = spreadSituations(shuffle([...dueItems, ...newItems], random));
  if (items.length === 0) items = shuffle(all, random).slice(0, target);
  return { items, dueCount: dueItems.length };
}
