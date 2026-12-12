// Pure parts of the content generator (no API, no database), shared with tests.
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  BANNED_PROMPT_FRAMES,
  BANNED_SLANG,
  DOMAIN_PROFILE,
  FUNCTIONS,
  type FunctionKey,
  GENERATOR_PROMPT_VERSION,
  GRAMMAR_TARGETS,
  LEVEL_GUIDE,
  LEVEL_WEIGHTS,
  LIMITS,
  type Mode,
  OVERUSED_MOTIFS,
  PREFERRED_CHUNKS,
  type Situation,
  SITUATIONS,
  type Topic,
  WRITTEN_CONTEXT,
  WRITTEN_LINKERS,
} from "./content-profile";

export const TRANSLATION_SHARE = 0.6;
/** A target phrase may appear in at most this many items of the whole set. */
export const MAX_PHRASE_USES = 2;

export const ItemSchema = z.object({
  prompt: z.string(),
  context: z.string(),
  meaning_units: z.array(z.object({ type: z.string(), value: z.string() })),
  reference_answers: z.array(z.string()),
  target_phrase: z.string(),
  // A label chosen after the sentence is written, never a constraint on it.
  grammar_target: z.enum(GRAMMAR_TARGETS),
  tags: z.array(z.string()),
});
export type GeneratedItem = z.infer<typeof ItemSchema>;
export const format = zodOutputFormat(ItemSchema);

export type Cell = {
  mode: Mode;
  situation: Situation;
  topic: Topic;
  fn: (typeof FUNCTIONS)[number];
  level: number;
};

export type DrawOptions = {
  /** Relative share of each level, e.g. { 1: 5, 2: 4, 3: 1 }. */
  levels?: Record<number, number>;
  /** Restrict the run to these situation keys (to fill gaps). */
  situations?: string[];
};

function weighted<T>(entries: [T, number][], random: () => number): T {
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = random() * total;
  for (const [value, w] of entries) {
    r -= w;
    if (r < 0) return value;
  }
  return entries[entries.length - 1][0];
}

/** The highest level a mode / situation can have: translation stops at 4, level 5 is interview only. */
export function maxLevel(mode: Mode, situation: Situation) {
  if (mode === "translation") return 4;
  return situation.key === "interview" ? 5 : 4;
}

/**
 * Draws n cells of the matrix situation × topic × mode × function × level. The situation is the
 * one furthest behind its weight (with a little jitter), so a run follows the weights; within it,
 * a few candidates are sampled and the one whose topic and function were used least is kept, so
 * every topic gets covered.
 */
export function drawCells(n: number, usedKeys: Map<string, number>, random: () => number = Math.random, options: DrawOptions = {}): Cell[] {
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(random() * arr.length)];
  const situations = options.situations?.length ? SITUATIONS.filter((s) => options.situations!.includes(s.key)) : SITUATIONS;
  if (!situations.length) throw new Error(`No known situation in: ${options.situations?.join(", ")}`);
  const levelEntries = Object.entries(options.levels ?? LEVEL_WEIGHTS).map(([l, w]) => [Number(l), w] as [number, number]);
  const used = (k: string) => usedKeys.get(k) ?? 0;
  const cells: Cell[] = [];
  for (let i = 0; i < n; i++) {
    let situation = situations[0];
    let lowest = Infinity;
    for (const s of situations) {
      const share = (used(`s|${s.key}`) + random()) / s.weight;
      if (share < lowest) {
        lowest = share;
        situation = s;
      }
    }
    let best: Cell | null = null;
    let bestScore = Infinity;
    for (let t = 0; t < 8; t++) {
      const topic = pick(situation.topics);
      const modes = topic.modes ?? (["translation", "quick_answer"] as const);
      const mode: Mode = modes.length === 1 ? modes[0] : random() < TRANSLATION_SHARE ? "translation" : "quick_answer";
      const fnKey: FunctionKey = pick(topic.functions ?? situation.functions);
      const cell: Cell = {
        mode,
        situation,
        topic,
        fn: FUNCTIONS.find((f) => f.key === fnKey)!,
        level: Math.min(weighted(levelEntries, random), maxLevel(mode, situation)),
      };
      const score =
        used(`t|${topic.key}`) * 3 +
        used(`t|${topic.key}|${mode}`) * 2 +
        used(`f|${situation.key}|${fnKey}`);
      if (score < bestScore) {
        bestScore = score;
        best = cell;
      }
    }
    const c = best!;
    for (const k of [`s|${c.situation.key}`, `t|${c.topic.key}`, `t|${c.topic.key}|${c.mode}`, `f|${c.situation.key}|${c.fn.key}`]) {
      usedKeys.set(k, used(k) + 1);
    }
    cells.push(c);
  }
  return cells;
}

/** The context is shown in italics under the question on a phone. */
export const MAX_QUICK_CONTEXT = 140;

export const SYSTEM = `You write practice items for a personal English speaking-drill app.

${DOMAIN_PROFILE}

He reads and writes English at B2 but speaks at B1, and he is only starting to speak. So every item must be something a real person says out loud at work, short enough to say in one breath. Transcripts of real meetings show that most turns are one short sentence of 8–15 words, and that a longer turn is a chain of short sentences joined by so / and / but. Write like that. The set mixes casual sentences (a call with a colleague) with more formal ones (a job interview); formal means polite, not long.

You write exactly ONE item per request, for the exercise type, situation, register, topic, communicative function and level you are given.

${LEVEL_GUIDE}

Spoken English in this set:
- One idea per sentence, at most two clauses. If there is more to say, use two short sentences.
- Contractions (I'm, don't, it's, we'll) and the plain connectors and / but / so / because.
- Chunks that real meetings are full of are welcome: ${PREFERRED_CHUNKS.join(" · ")}
- In the casual and neutral registers do not use "Although", "However" or "; however". In the formal register (job interview) stay polite and just as simple.
- No slang or idioms above B1 ("do you reckon", "ballpark it", "rain on the parade") and no business jargon.

Exercise type "translation":
- Write the Czech sentence first, the way a Czech developer really says it out loud (anglicisms like "mergnout", "deploy", "PR", "bug", "release" are fine where natural). Only then write the English. The Czech must not read like a translation from English.
- "prompt": that Czech sentence – one short sentence, or two very short ones.
- "context": one short Czech line saying who he is talking to and where. It is always a spoken situation (a call, a meeting, in person), never Slack, e-mail or a written comment.
- "meaning_units": 1–4 units a correct translation must keep, each {type, value}; type is one of who, what, when, negation, modality, politeness, condition, quantity, other; value in English. They describe the meaning, never a grammar form.
- "reference_answers": 2–3 natural English versions that differ in wording. The first one is the simplest. They are examples, not an answer key.

Exercise type "quick_answer":
- "prompt": what the other person says to him, in direct speech, in English, with ONE question (at most one question mark). For example "Can you see my screen?" – not a description of a scenario such as "How would you respond if…", "What would you say…", "Imagine…" or "Suppose…". In a job interview use the kinds of questions interviewers really ask ("Tell me a bit about yourself.", "Why are you looking for a new job?", "Tell me about a time you disagreed with a colleague."), not hypothetical scenarios.
- He sees only the question and the context line, nothing else. A short, direct answer to the question must count as a full answer. So if the item trains a particular move (refusing with a reason, disagreeing, checking what something means, offering an alternative), the question itself must ask for it, or the context must say his position in one short sentence after a dash or a full stop, e.g. "Kolega chce mergnout opravu bez testů. Nesouhlasíš – řekni proč." or "Manažer se ptá na termín. Nejdřív si ujasni, co znamená „hotové“." Never write example answers that rely on an intention the learner cannot see.
- If the question points at a particular situation he cannot see (this task, the bug, my PR, this screen, the build, what he did yesterday, what he is doing right now, whether a plan is realistic), the context must also give 2–3 facts of that situation as short Czech notes, so that he knows what to answer. When the question asks him to choose ("Which part…?", "Which option…?", "What should we do first?") and does not name the options itself, the context lists 2–3 options after a colon, e.g. "Refinement, ptá se product owner. Úkol: UI, napojení na API a testy. Backend ještě není hotový." or "Incident, ptá se vedoucí. Možnosti: zjistit dopad, rollback, vypnout flag." For any other question about the situation, the context says what thing they are talking about and what state it is in, e.g. "Standup, ptá se PO. Obrazovka portfolia: chybí opravit loading stav a projít review." Write the facts as notes, not as a ready sentence to translate, and do not hint the English wording. Both example answers use these facts and add nothing that contradicts them. Questions about his own experience, opinion or general knowledge (a job interview, small talk, "How do you usually…") need no facts.
- "context": in Czech, who is speaking and where, plus the facts and his position when the item needs them (see above). At most two short sentences and ${MAX_QUICK_CONTEXT} characters, because it is shown under the question on a phone.
- "meaning_units": 2–3 optional ideas for a richer answer, each {type: "point", value} in English. They are suggestions, not requirements.
- "reference_answers": exactly 2 example answers in the first person, made of short spoken sentences and plausible for his profile. Each one starts with a direct answer to the question (yes / no / a time / a choice) and only then adds a reason or a detail. The first one is short: one or two sentences.

Both types:
- "target_phrase": the one chunk worth learning from this item, 2–7 words, copied word for word from one of the reference answers (a continuous part of it, no "…"). Pick a reusable spoken chunk rather than a technical noun phrase.
- "grammar_target": only a label. When the sentence is finished, pick the entry that fits it best. Never bend a sentence to show a grammar point.
- "tags": 2–4 short lowercase English tags.
- Keep to the word limits in the request. A script counts the words and throws away anything over the limit, so stay a word or two under.
- The existing set repeats these motifs too often, so stay away from them: ${OVERUSED_MOTIFS.join("; ")}.
- Do not repeat or closely paraphrase any sentence listed under "Avoid", and do not reuse a target phrase listed as already used.`;

/** The word limits of one cell, as [prompt, each reference]. */
export function limitsFor(cell: Pick<Cell, "mode" | "level">) {
  const l = LIMITS[cell.mode];
  const at = (arr: readonly number[]) => arr[Math.min(cell.level, arr.length) - 1];
  return { prompt: at(l.prompt), reference: at(l.reference) };
}

export function userPrompt(cell: Cell, avoid: string[], usedPhrases: string[] = []) {
  const limits = limitsFor(cell);
  return [
    `Exercise type: ${cell.mode}`,
    `Situation: ${cell.situation.label}`,
    `Register: ${cell.situation.register}`,
    `Topic: ${cell.topic.label}`,
    `Communicative function: ${cell.fn.label}`,
    `Level: ${cell.level}`,
    cell.mode === "translation"
      ? `Word limits: the Czech sentence at most ${limits.prompt} words; each English reference at most ${limits.reference} words.`
      : `Word limits: the question at most ${limits.prompt} words; each example answer at most ${limits.reference} words.`,
    avoid.length ? `Avoid (already used):\n${avoid.map((s) => `- ${s}`).join("\n")}` : "Avoid: (nothing yet)",
    usedPhrases.length ? `Target phrases already used: ${usedPhrases.join(" · ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Words that carry a letter or a digit; a lone dash does not count, "I'm" is one word. */
export function countWords(s: string) {
  return s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Lower case, straight apostrophes, no punctuation: the form used to compare sentences. */
export function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** What the set already contains, for the duplicate checks. Mutated by `remember`. */
export type Known = { sentences: Set<string>; phrases: Map<string, number> };
export const emptyKnown = (): Known => ({ sentences: new Set(), phrases: new Map() });

export function remember(known: Known, row: { mode: string; prompt: string; reference_answers: string[]; target_phrase: string }) {
  known.sentences.add(normalize(row.prompt));
  // A translation's English side is one sentence, so it can collide with another item as well.
  if (row.mode === "translation") for (const r of row.reference_answers) known.sentences.add(normalize(r));
  const phrase = normalize(row.target_phrase);
  if (phrase) known.phrases.set(phrase, (known.phrases.get(phrase) ?? 0) + 1);
}

function nearDuplicate(sentence: string, known: Known) {
  const n = normalize(sentence);
  if (known.sentences.has(n)) return true;
  const words = new Set(n.split(" "));
  if (words.size < 5) return false;
  for (const other of known.sentences) {
    const o = new Set(other.split(" "));
    if (o.size < 5) continue;
    let shared = 0;
    for (const w of words) if (o.has(w)) shared++;
    // Share of the longer sentence's words: one changed word in a six-word sentence still counts.
    if (shared / Math.max(words.size, o.size) >= 0.8) return true;
  }
  return false;
}

const CZECH_LETTERS = /[ěščřžýáíéůúťďň]/i;

/** Functions whose example answers take a position the question alone does not reveal. */
const HIDDEN_STANCE = new Set<string>(["refuse", "push_back", "clarify"]);
/** A yes/no question: "Can we skip the tests?", "Could you…", "Is that OK?", "…, right?" */
const CLOSED_QUESTION = /^(hey,?\s+|so,?\s+)?(can|could|would|will|should|shall|is|are|was|do|does|did|have|has|may)\b|,\s*right\?\s*$/i;
/** A context line with a second part that states his position: "… . Nesouhlasíš." or "… – nechceš." */
const STANCE_CUE = /[.!]\s+\S|\s[–-]\s\S/;

/** A question about a scene he cannot see: "this task", "my PR", "the build", "What happened?", "Is that realistic?" */
const SCENE_REFERENCE =
  /\b(this|that|these|the|my|your|our)\s+(task|story|ticket|bug|fix|crash|incident|issue|pr|pull request|review|screen|build|release|feature|estimate|endpoint|api|spec|designs?|refactor|sprint|demo|chart|plan)\b|\bwhat (are|were) you (doing|working on)\b|\bwhat did you (get done|do) yesterday\b|\bwhat happened\b|\bis (that|it|this) realistic\b|\bwhere are you with\b|\bnext steps\b/i;
/** A question that asks him to pick one of several things. */
const CHOICE_QUESTION =
  /^\s*(so,?\s+|okay,?\s+)?which\b|\bwhich (part|one|option|design|story|approach)\b|\bwhat (should|do) we do (first|now)\b|\bwhat do you (suggest|propose)\b/i;
/** The question names the options itself: "…: roll back, turn off the flag, or ship a hotfix?" */
const OPTIONS_IN_QUESTION = /\bor\b/i;
/** A list of options in the context: "Možnosti: zjistit dopad, rollback, vypnout flag." */
const OPTIONS_CUE = /:[^.]*(,|\s(a|nebo)\s)/;
/** A context line that goes on after who is speaking: a second sentence or a list after a colon. */
const FACTS_CUE = /[.:]\s+\S/;

/** Sentences in an answer; "e.g." and decimals are rare enough in spoken answers to ignore. */
export function sentenceCount(s: string) {
  return s.split(/[.?!]+(?:\s+|$)/).filter((p) => /[\p{L}\p{N}]/u.test(p)).length;
}

/**
 * The checks every generated item has to pass before it is stored. Returns the reasons it
 * fails (empty = fine). Lengths, the target phrase and the banned patterns are decided here
 * and not left to the model.
 */
export function checkItem(cell: Cell, item: GeneratedItem, known: Known = emptyKnown()): string[] {
  const problems: string[] = [];
  const prompt = item.prompt.trim();
  const refs = item.reference_answers.map((r) => r.trim()).filter(Boolean).slice(0, cell.mode === "quick_answer" ? 2 : 3);
  const limits = limitsFor(cell);
  if (!prompt) problems.push("empty prompt");
  if (refs.length < 2) problems.push("fewer than two reference answers");

  if (countWords(prompt) > limits.prompt) problems.push(`prompt has ${countWords(prompt)} words, limit ${limits.prompt}`);
  for (const r of refs) {
    if (countWords(r) > limits.reference) problems.push(`reference has ${countWords(r)} words, limit ${limits.reference}`);
    if (CZECH_LETTERS.test(r)) problems.push("reference is not English");
    if (BANNED_SLANG.test(r)) problems.push("slang above B1 in a reference");
    if (cell.situation.register !== "formal" && WRITTEN_LINKERS.test(r)) problems.push("written-style linker in a spoken reference");
  }

  if (cell.mode === "quick_answer") {
    if (refs[0] && sentenceCount(refs[0]) > 2) problems.push("first example answer has more than two sentences");
    if (HIDDEN_STANCE.has(cell.fn.key) && CLOSED_QUESTION.test(prompt) && !STANCE_CUE.test(item.context.trim())) {
      problems.push("closed question with a hidden position: the context must say what he wants");
    }
    // An interviewer asks about his own experience ("What happened?"), which he knows.
    if (cell.situation.key !== "interview" && SCENE_REFERENCE.test(prompt) && !FACTS_CUE.test(item.context.trim())) {
      problems.push("question about a scene he cannot see: the context must give its facts");
    }
    if (cell.situation.key !== "interview" && CHOICE_QUESTION.test(prompt) && !OPTIONS_IN_QUESTION.test(prompt) && !OPTIONS_CUE.test(item.context)) {
      problems.push("question asks him to choose: the context must list the options");
    }
    if (item.context.trim().length > MAX_QUICK_CONTEXT) problems.push(`context is longer than ${MAX_QUICK_CONTEXT} characters`);
    if (CZECH_LETTERS.test(prompt)) problems.push("quick-answer prompt is not English");
    if ((prompt.match(/\?/g) ?? []).length > 1) problems.push("more than one question in the prompt");
    if (BANNED_PROMPT_FRAMES.test(prompt)) problems.push("prompt describes a scenario instead of direct speech");
    if (BANNED_SLANG.test(prompt)) problems.push("slang above B1 in the prompt");
  }
  if (WRITTEN_CONTEXT.test(item.context)) problems.push("context is a written situation");
  if (!item.context.trim()) problems.push("empty context");
  if (!item.meaning_units.length) problems.push("no meaning units");

  const phrase = item.target_phrase.trim();
  const phraseWords = countWords(phrase);
  if (/\.\.\.|…/.test(phrase)) problems.push("target phrase has an ellipsis");
  if (phraseWords < 2 || phraseWords > 7) problems.push(`target phrase has ${phraseWords} words, must be 2–7`);
  const flat = (s: string) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ");
  if (!refs.some((r) => flat(r).includes(flat(phrase)))) problems.push("target phrase is not word for word in a reference");
  if ((known.phrases.get(normalize(phrase)) ?? 0) >= MAX_PHRASE_USES) problems.push("target phrase already used twice");

  if (prompt && nearDuplicate(prompt, known)) problems.push("prompt duplicates an existing sentence");
  if (cell.mode === "translation" && refs[0] && nearDuplicate(refs[0], known)) problems.push("reference duplicates an existing sentence");
  return problems;
}

/** Validates one generated item and turns it into a DB row; null when it fails `checkItem`. */
export function toItemRow(cell: Cell, item: GeneratedItem, model: string, known: Known = emptyKnown()) {
  if (checkItem(cell, item, known).length) return null;
  const quick = cell.mode === "quick_answer";
  return {
    mode: cell.mode,
    prompt: item.prompt.trim(),
    context: item.context.trim(),
    situation: cell.situation.key,
    communicative_function: cell.fn.key,
    grammar_target: item.grammar_target,
    level: cell.level,
    meaning_units: item.meaning_units.slice(0, quick ? 3 : 4),
    reference_answers: item.reference_answers.map((r) => r.trim()).filter(Boolean).slice(0, quick ? 2 : 3),
    target_phrase: item.target_phrase.trim(),
    // The topic key goes first, so later runs can see which topics are already covered.
    tags: [cell.topic.key, ...item.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)].slice(0, 5),
    source: "generated",
    generator_model: model,
    generator_prompt_version: GENERATOR_PROMPT_VERSION,
  };
}

/** Messages API parameters for one generation request (used by the batch run and the live test). */
export function requestParams(cell: Cell, recent: string[], model: string, usedPhrases: string[] = []) {
  return {
    model,
    // Opus 5.5 always thinks (effort medium); the budget covers thinking + the JSON, or the
    // output is cut off mid-object (stop_reason "max_tokens").
    max_tokens: 16000,
    system: [{ type: "text" as const, text: SYSTEM, cache_control: { type: "ephemeral" as const } }],
    messages: [{ role: "user" as const, content: userPrompt(cell, recent, usedPhrases) }],
    output_config: { effort: "medium" as const, format: { type: format.type, schema: format.schema } },
  };
}
