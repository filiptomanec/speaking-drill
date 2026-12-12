// "Na co se zaměřit" on the stats page: everything that is counted, without AI. Pure functions
// over the answers of one input mode, so they can be tested without a database.
import { pragueParts } from "./stats";
import type { ErrorCategory, Grade, GradeError, Item } from "./types";

/** Fewer graded answers in the window than this: no points yet, only a line N/20. */
export const FOCUS_MIN_ANSWERS = 20;
export const FOCUS_WINDOW_DAYS = 7;
/** Sentences in one "Procvičit" set. */
export const PRACTICE_SIZE = 8;

export type FocusItem = Pick<Item, "id" | "mode" | "prompt" | "situation" | "grammar_target" | "target_phrase" | "tags">;

export type FocusAttempt = {
  id: string;
  created_at: Date;
  input_mode: "voice" | "text";
  passed: boolean | null;
  excluded: boolean;
  response_text: string;
  grade: Grade | null;
  item: FocusItem;
};

export type FocusWindow = {
  from: Date;
  to: Date;
  /** Graded answers in the window (excluded ones left out). */
  attempts: FocusAttempt[];
  /** No answer in the last 7 days: the window is the last week he practised. */
  idle: boolean;
};

/** One mistake on a card: always text stored with the answer, never written by a model. */
export type FocusExample = {
  attemptId: string;
  itemId: string;
  span: string;
  correction: string;
  explanation: string;
  category: ErrorCategory;
};

export type FocusTopic = {
  key: string;
  title: string;
  /** Mistakes behind the point (the number on the card). */
  count: number;
  examples: FocusExample[];
  /** Two short lines "X = … · Y = …"; `*word*` marks a key word. Null: use the first example's explanation. */
  rule: string[] | null;
  practice: { itemIds: string[]; grammarTargets: string[]; tags: string[] };
};

const DAY = 86400000;
const WEIGHT: Record<GradeError["severity"], number> = { blocks_understanding: 3, noticeable: 1, cosmetic: 0 };

/** Answers of one input mode that count: graded, not excluded. */
function graded(attempts: FocusAttempt[], inputMode: "voice" | "text") {
  return attempts.filter((a) => a.input_mode === inputMode && !a.excluded && a.grade != null);
}

/** The last 7 days; if he did not practise in them, the 7 days up to his last answer. */
export function focusWindow(attempts: FocusAttempt[], inputMode: "voice" | "text", now = new Date()): FocusWindow | null {
  const all = graded(attempts, inputMode)
    .filter((a) => a.created_at <= now)
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  if (all.length === 0) return null;
  const from = new Date(now.getTime() - FOCUS_WINDOW_DAYS * DAY);
  const recent = all.filter((a) => a.created_at >= from);
  if (recent.length > 0) return { from, to: now, attempts: recent, idle: false };
  const to = all[all.length - 1].created_at;
  const idleFrom = new Date(to.getTime() - FOCUS_WINDOW_DAYS * DAY);
  return { from: idleFrom, to, attempts: all.filter((a) => a.created_at >= idleFrom), idle: true };
}

/** Lowercase, no punctuation, single spaces: for comparing a correction or a phrase. */
export function norm(s: string) {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mistakes(w: FocusWindow) {
  const out: (FocusExample & { weight: number; at: number })[] = [];
  for (const a of w.attempts) {
    for (const e of a.grade?.errors ?? []) {
      const weight = WEIGHT[e.severity] ?? 0;
      if (!weight || !e.span.trim() || !e.correction.trim()) continue;
      out.push({
        attemptId: a.id,
        itemId: a.item.id,
        span: e.span.trim(),
        correction: e.correction.trim(),
        explanation: e.explanation_cs.trim(),
        category: e.category,
        weight,
        at: a.created_at.getTime(),
      });
    }
  }
  return out;
}

/** Point titles for the counted fallback (the AI names its own topics). */
export const CATEGORY_TITLES: Record<ErrorCategory, string> = {
  article: "Členy a / an / the",
  tense: "Časy",
  preposition: "Předložky",
  word_order: "Slovosled",
  agreement: "Shoda a množné číslo",
  wrong_word: "Volba slova",
  collocation: "Slovní spojení",
  czechism: "Čechismy",
  missing_word: "Chybějící slovo",
  other: "Stavba věty",
};

/** Which sentences practise a category (item tags), for the counted fallback. */
export const CATEGORY_PRACTICE_TAGS: Partial<Record<ErrorCategory, string[]>> = {
  article: ["articles"],
  preposition: ["prepositions of time"],
  tense: ["present perfect", "present continuous", "past continuous", "past perfect"],
  agreement: ["quantifiers"],
  collocation: ["phrasal verbs"],
  word_order: ["indirect questions"],
  other: ["gerund vs infinitive"],
};

/** Examples in the order a card shows them: the most frequent pair first, then the most recent. */
function orderExamples(list: ReturnType<typeof mistakes>) {
  const pairCount = new Map<string, number>();
  for (const m of list) pairCount.set(pairKey(m), (pairCount.get(pairKey(m)) ?? 0) + 1);
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => (pairCount.get(pairKey(b)) ?? 0) - (pairCount.get(pairKey(a)) ?? 0) || b.at - a.at)
    .filter((m) => {
      // One example per pair: "until tomorrow → by tomorrow" twice says nothing new.
      if (seen.has(pairKey(m))) return false;
      seen.add(pairKey(m));
      return true;
    })
    .map((m): FocusExample => ({ attemptId: m.attemptId, itemId: m.itemId, span: m.span, correction: m.correction, explanation: m.explanation, category: m.category }));
}

const pairKey = (m: { span: string; correction: string }) => `${norm(m.span)}→${norm(m.correction)}`;

/**
 * Up to three points without AI: mistakes grouped by category (cosmetic ones left out), ordered
 * by count × severity (blocks understanding 3, noticeable 1), each with at least two mistakes.
 */
export function countedTopics(w: FocusWindow, limit = 3): FocusTopic[] {
  const byCat = new Map<ErrorCategory, ReturnType<typeof mistakes>>();
  for (const m of mistakes(w)) byCat.set(m.category, [...(byCat.get(m.category) ?? []), m]);
  return [...byCat.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([cat, list]) => ({ cat, list, score: list.reduce((s, m) => s + m.weight, 0) }))
    .sort((a, b) => b.score - a.score || b.list.length - a.list.length)
    .slice(0, limit)
    .map(({ cat, list }) => {
      const examples = orderExamples(list);
      return {
        key: `cat:${cat}`,
        title: CATEGORY_TITLES[cat],
        count: list.length,
        examples,
        rule: null,
        // Every sentence where it happened (example pairs first), then the same kind of grammar.
        practice: { itemIds: unique([...examples, ...[...list].reverse()].map((e) => e.itemId)), grammarTargets: [], tags: CATEGORY_PRACTICE_TAGS[cat] ?? [] },
      };
    });
}

export type RepeatedFix = { span: string; correction: string; count: number; explanation: string; itemIds: string[] };

/** "Používáš, ale špatně": the same correction twice or more in the window. */
export function repeatedFixes(w: FocusWindow, limit = 5): RepeatedFix[] {
  const groups = new Map<string, ReturnType<typeof mistakes>>();
  for (const m of mistakes(w)) groups.set(pairKey(m), [...(groups.get(pairKey(m)) ?? []), m]);
  return [...groups.values()]
    .filter((g) => g.length >= 2)
    .sort((a, b) => b.length - a.length || b[b.length - 1].at - a[a.length - 1].at)
    .slice(0, limit)
    .map((g) => ({
      span: g[g.length - 1].span,
      correction: g[g.length - 1].correction,
      count: g.length,
      explanation: g.find((m) => m.explanation)?.explanation ?? "",
      itemIds: unique(g.map((m) => m.itemId)),
    }));
}

/** The phrase without "…", "sb/sth" placeholders and punctuation, for finding it in an answer. */
export function phraseCore(phrase: string) {
  return norm(phrase.replace(/\.{3}|…/g, " ").replace(/\b(sb|sth|someone|something)\b/gi, " "));
}

export function usedPhrase(response: string, phrase: string) {
  const core = phraseCore(phrase);
  if (!core) return false;
  return ` ${norm(response)} `.includes(` ${core} `);
}

export type PhraseUsage = { used: number; total: number; unused: { phrase: string; itemId: string }[]; avoided: number };

/** "Vyhýbáš se": how often his answer used the sentence's target phrase, and which ones it did not. */
export function phraseUsage(w: FocusWindow, limit = 3): PhraseUsage {
  let used = 0;
  let total = 0;
  let avoided = 0;
  const unused: { phrase: string; itemId: string }[] = [];
  const seen = new Set<string>();
  for (const a of [...w.attempts].reverse()) {
    if (a.grade?.avoided_hard_part) avoided++;
    if (!phraseCore(a.item.target_phrase)) continue;
    total++;
    if (usedPhrase(a.response_text, a.item.target_phrase)) used++;
    else if (!seen.has(phraseCore(a.item.target_phrase))) {
      seen.add(phraseCore(a.item.target_phrase));
      unused.push({ phrase: a.item.target_phrase.trim(), itemId: a.item.id });
    }
  }
  return { used, total, unused: unused.slice(0, limit), avoided };
}

export type SituationStat = { situation: string; passed: number; total: number };

/** "Slabší situace": situations with at least 3 answers whose pass rate is below his overall rate. */
export function weakSituations(w: FocusWindow, limit = 3): SituationStat[] {
  const by = new Map<string, SituationStat>();
  let passed = 0;
  for (const a of w.attempts) {
    const s = by.get(a.item.situation) ?? { situation: a.item.situation, passed: 0, total: 0 };
    s.total++;
    if (a.passed) {
      s.passed++;
      passed++;
    }
    by.set(a.item.situation, s);
  }
  const overall = w.attempts.length ? passed / w.attempts.length : 0;
  return [...by.values()]
    .filter((s) => s.total >= 3 && s.passed / s.total < overall)
    .sort((a, b) => a.passed / a.total - b.passed / b.total || b.total - a.total)
    .slice(0, limit);
}

export type PracticeCandidate = FocusItem & { due: boolean; seen: boolean };

/**
 * The sentences of one "Procvičit" set: first the sentences where the mistake happened (in the
 * given order), then sentences with the same grammar target, tag or situation – those waiting
 * for review first, then new ones, then the rest. No new sentences are generated, so a topic
 * with few sentences gives a shorter set.
 */
export function pickPracticeItems(
  spec: { itemIds?: string[]; grammarTargets?: string[]; tags?: string[]; situation?: string; phrases?: boolean },
  candidates: PracticeCandidate[],
  size = PRACTICE_SIZE,
  random: () => number = Math.random,
) {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const out: string[] = [];
  for (const id of spec.itemIds ?? []) {
    if (byId.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= size) return out;
  }
  const targets = new Set((spec.grammarTargets ?? []).map(norm));
  const tags = new Set((spec.tags ?? []).map(norm));
  const matches = candidates.filter(
    (c) =>
      !out.includes(c.id) &&
      (targets.has(norm(c.grammar_target)) || c.tags.some((t) => tags.has(norm(t))) || (spec.situation != null && c.situation === spec.situation)),
  );
  const rank = (c: PracticeCandidate) => (c.due ? 0 : c.seen ? 2 : 1);
  const shuffled = matches.map((c) => ({ c, r: random() })).sort((a, b) => rank(a.c) - rank(b.c) || a.r - b.r);
  for (const { c } of shuffled) {
    if (out.length >= size) break;
    out.push(c.id);
  }
  return out;
}

function unique<T>(xs: T[]) {
  return [...new Set(xs)];
}

/** "8. 12." – "14. 12." for the window line. */
export function windowLabel(w: FocusWindow) {
  const a = pragueParts(w.from);
  const b = pragueParts(w.to);
  return a.month === b.month ? `${a.day}.–${b.day}. ${b.month}.` : `${a.day}. ${a.month}. – ${b.day}. ${b.month}.`;
}

/** "1 odpověď", "3 odpovědi", "146 odpovědí". */
export function answersLabel(n: number) {
  return `${n} ${n === 1 ? "odpověď" : n >= 2 && n <= 4 ? "odpovědi" : "odpovědí"}`;
}
