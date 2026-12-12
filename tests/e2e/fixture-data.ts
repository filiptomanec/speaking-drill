// Historic attempts seeded into the E2E database, and what the stats page must show for them.
// They sit in past weeks, so attempts made by the E2E tests themselves (this week) never change them.
import { weekStart } from "../../src/lib/stats";

const DAY = 86400000;

/** Wednesday noon of the week `weeksAgo` weeks before `now` (Prague weeks). */
export function wednesdayOf(weeksAgo: number, now = new Date()) {
  return new Date(weekStart(new Date(now.getTime() - weeksAgo * 7 * DAY)).getTime() + 2 * DAY + 12 * 3600000);
}

type FixtureAttempt = {
  weeksAgo: number;
  mode: "translation" | "quick_answer";
  input_mode: "voice" | "text";
  passed: boolean;
  on_time: boolean;
  first_word_latency_ms: number;
  ms_per_reference_word: number | null;
  words_per_minute: number | null;
  errors: ("article" | "tense" | "preposition")[];
};

export const FIXTURE_ATTEMPTS: FixtureAttempt[] = [
  // 3 weeks ago, speaking, translation: 4 new items, 3 right and on time → 75 %
  { weeksAgo: 3, mode: "translation", input_mode: "voice", passed: true, on_time: true, first_word_latency_ms: 1200, ms_per_reference_word: 900, words_per_minute: 100, errors: ["article"] },
  { weeksAgo: 3, mode: "translation", input_mode: "voice", passed: true, on_time: true, first_word_latency_ms: 1400, ms_per_reference_word: 1000, words_per_minute: 120, errors: ["article", "tense"] },
  { weeksAgo: 3, mode: "translation", input_mode: "voice", passed: true, on_time: true, first_word_latency_ms: 1600, ms_per_reference_word: 1100, words_per_minute: 140, errors: [] },
  { weeksAgo: 3, mode: "translation", input_mode: "voice", passed: false, on_time: false, first_word_latency_ms: 900, ms_per_reference_word: 500, words_per_minute: 200, errors: ["preposition"] },
  // 2 weeks ago, writing, quick answer: 2 new items, 1 right and on time → 50 %
  { weeksAgo: 2, mode: "quick_answer", input_mode: "text", passed: true, on_time: true, first_word_latency_ms: 2000, ms_per_reference_word: null, words_per_minute: null, errors: [] },
  { weeksAgo: 2, mode: "quick_answer", input_mode: "text", passed: true, on_time: false, first_word_latency_ms: 9000, ms_per_reference_word: null, words_per_minute: null, errors: [] },
];

export const EXPECTED = {
  voiceWeek: { weeksAgo: 3, rate: "75 %", n: "(n = 4)", msPerWord: "1,00 s", msPerWordN: "(n = 3)", tempo: "120", tempoN: "(n = 3)" },
  textWeek: { weeksAgo: 2, rate: "50 %", n: "(n = 2)", latency: "5,5 s", latencyN: "(n = 2)" },
};

// "Na co se zaměřit": 24 graded spoken answers in the week 5 weeks ago, on real seed sentences.
// The stats page is opened with ?now=FOCUS_NOW (local tests only), so answers the E2E tests
// make today never get into this window.
export const FOCUS_WEEKS_AGO = 5;
export const focusNow = () => new Date(wednesdayOf(FOCUS_WEEKS_AGO).getTime() + 2 * 3600000);
/** Ten days later: nothing in the last 7 days, so the page shows his last week (idle). */
export const focusIdleNow = () => new Date(wednesdayOf(FOCUS_WEEKS_AGO).getTime() + 10 * DAY);
/** Writing in the week of its two fixture answers: too few for points. */
export const focusFewNow = () => new Date(wednesdayOf(2).getTime() + 2 * 3600000);

type FocusErr = { span: string; correction: string; category: "article" | "preposition" | "tense" | "wrong_word"; severity: "noticeable" | "blocks_understanding" | "cosmetic" };
const few: FocusErr = { span: "in few hours", correction: "in a few hours", category: "article", severity: "noticeable" };
const empty: FocusErr = { span: "missing empty state", correction: "an empty state", category: "article", severity: "noticeable" };
const until: FocusErr = { span: "until tomorrow", correction: "by tomorrow", category: "preposition", severity: "noticeable" };
const at: FocusErr = { span: "at Friday", correction: "by Friday", category: "preposition", severity: "blocks_understanding" };
const tense: FocusErr = { span: "will be documented", correction: "has been documented", category: "tense", severity: "noticeable" };
const cosmetic: FocusErr = { span: "the", correction: "a", category: "wrong_word", severity: "cosmetic" };

/** [seed index, passed, errors, used the target phrase] – index into content/seed.json. */
export const FOCUS_FIXTURE: [number, boolean, FocusErr[], boolean][] = [
  [0, true, [few], false],
  [1, true, [empty, cosmetic], true],
  [2, false, [until], false],
  [3, true, [], true],
  [4, true, [few], false],
  [5, false, [at], false],
  [6, true, [], true],
  [7, true, [tense], false],
  [8, true, [empty], false],
  [9, true, [], true],
  [10, false, [until], false],
  [11, false, [few, tense], false],
  [12, true, [], false],
  [13, true, [cosmetic], true],
  [14, true, [], false],
  [15, false, [], false],
  [16, true, [few], false],
  [17, true, [], true],
  [18, true, [], false],
  [19, true, [], false],
  [5, false, [], false],
  [11, false, [], false],
  [0, true, [], true],
  [1, true, [], false],
];
