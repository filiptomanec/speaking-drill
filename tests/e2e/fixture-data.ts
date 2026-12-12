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
  // Speaking fixtures in the last 28 days include two article errors.
  voiceError: "členy",
};
