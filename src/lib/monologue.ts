// "Třikrát rychleji": one longer answer said three times, each time with less time (the 4/3/2
// technique, shortened for a phone). Shared by the server and the client: no server imports.
import { expand, isFiller, tokens } from "./metrics";
import { PAUSE_THRESHOLD_MS } from "./config";
import type { TranscriptWord } from "./transcription/types";

/** Time for each of the three takes. Studies used 4/3/2 minutes; 90/60/45 s fits a phone. */
export const TAKE_LIMITS_MS = [90_000, 60_000, 45_000] as const;
export const TAKES = TAKE_LIMITS_MS.length;
/** Thinking time before the first take: three points, no full sentences. */
export const PREP_MS = 30_000;

export const MONOLOGUE_TOPICS = ["interview", "team", "mix"] as const;
export type MonologueTopic = (typeof MONOLOGUE_TOPICS)[number];

export type MonologuePrompt = {
  id: string;
  /** "interview" (job interview) or "team" (meetings with the team). */
  topic: "interview" | "team";
  /** A key of SITUATION_CS. */
  situation: string;
  prompt: string;
  /** One line that sets the scene (optional). */
  context?: string;
};

/** Speed of one take, from the word timings only (no AI). */
export type TakeMetrics = {
  /** Words without fillers. */
  wordCount: number;
  speechDurationMs: number | null;
  /** Words (without fillers) per minute of speech. */
  wordsPerMinute: number | null;
  /** Silences of at least PAUSE_THRESHOLD_MS between words. */
  pauseCount: number;
  /** Of those, pauses inside a sentence (the word before has no punctuation): searching for words. */
  midPauseCount: number;
  /** Mid-sentence pauses per 100 words: comparable between a long and a short take. */
  midPausesPer100: number | null;
  /** Average number of words said between two pauses. */
  meanRunWords: number | null;
  longestPauseMs: number;
  fillerCount: number;
};

/** After the first take: what to fix and what to say instead of searching. */
export type CoachFeedback = {
  corrections: { span: string; correction: string; explanation_cs: string }[];
  phrases: { phrase: string; where_cs: string }[];
  /** His content in 2–4 short English points: the outline for takes 2 and 3. */
  points: string[];
};

/** After the third take: was the message kept while getting faster. */
export type RoundReview = {
  /** Points of the outline still in the third take. */
  points_kept: boolean[];
  /** Which suggested phrases he used in the third take. */
  phrases_used: boolean[];
  /** Were the two corrections applied in the third take (true / false / null: did not come up). */
  corrections_applied: (boolean | null)[];
  note_cs: string;
};

export type TakeResult = {
  take: number;
  metrics: TakeMetrics;
  autoStopped: boolean;
};

export type RoundHistory = { startedAt: string; firstWpm: number | null; firstMidPausesPer100: number | null };

export type SubmitTakeResponse = {
  take: number;
  metrics: TakeMetrics;
  /** Take 1 only (null when the AI part failed: the round goes on without it). */
  feedback?: CoachFeedback | null;
  feedbackError?: string | null;
  /** Take 2 and 3: which phrases appear in this take (no AI, a word match). */
  phrasesUsed?: boolean[];
  /** Take 3 only. */
  review?: RoundReview | null;
  reviewError?: string | null;
  takes?: TakeResult[];
  /** Take 3 only: first takes of earlier rounds (new topics), oldest first. */
  history?: RoundHistory[];
};

const BOUNDARY = /[.,!?;:…–—]$/;

export function takeMetrics(words: TranscriptWord[], pauseThresholdMs = PAUSE_THRESHOLD_MS): TakeMetrics {
  const content = words.filter((w) => !isFiller(w.word));
  const fillerCount = words.length - content.length;
  let pauseCount = 0;
  let midPauseCount = 0;
  let longestPauseMs = 0;
  const runs: number[] = [];
  let run = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (i > 0) {
      const gap = (w.start - words[i - 1].end) * 1000;
      longestPauseMs = Math.max(longestPauseMs, Math.round(gap));
      if (gap >= pauseThresholdMs) {
        pauseCount++;
        const before = (words[i - 1].punctuated_word ?? words[i - 1].word).trim();
        if (!BOUNDARY.test(before)) midPauseCount++;
        if (run > 0) runs.push(run);
        run = 0;
      }
    }
    if (!isFiller(w.word)) run++;
  }
  if (run > 0) runs.push(run);

  if (content.length === 0) {
    return {
      wordCount: 0,
      speechDurationMs: null,
      wordsPerMinute: null,
      pauseCount,
      midPauseCount,
      midPausesPer100: null,
      meanRunWords: null,
      longestPauseMs,
      fillerCount,
    };
  }
  const first = content[0];
  const last = content[content.length - 1];
  const speechDurationMs = Math.max(1, Math.round((last.end - first.start) * 1000));
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    wordCount: content.length,
    speechDurationMs,
    wordsPerMinute: content.length >= 3 ? round1(content.length / (speechDurationMs / 60_000)) : null,
    pauseCount,
    midPauseCount,
    midPausesPer100: content.length >= 10 ? round1((midPauseCount / content.length) * 100) : null,
    meanRunWords: runs.length ? round1(runs.reduce((s, r) => s + r, 0) / runs.length) : null,
    longestPauseMs,
    fillerCount,
  };
}

/**
 * The words around the longest pauses inside a sentence ("… we decided to ‖ migrate the …"):
 * where he searched for words, so the suggested phrases can aim there.
 */
export function stuckPlaces(words: TranscriptWord[], max = 3, pauseThresholdMs = PAUSE_THRESHOLD_MS) {
  const gaps: { i: number; ms: number }[] = [];
  for (let i = 1; i < words.length; i++) {
    const ms = (words[i].start - words[i - 1].end) * 1000;
    const before = (words[i - 1].punctuated_word ?? words[i - 1].word).trim();
    if (ms >= pauseThresholdMs && !BOUNDARY.test(before)) gaps.push({ i, ms });
  }
  return gaps
    .sort((a, b) => b.ms - a.ms)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map(({ i, ms }) => {
      const say = (from: number, to: number) =>
        words
          .slice(Math.max(0, from), Math.max(0, to))
          .map((w) => w.punctuated_word ?? w.word)
          .join(" ");
      return `${say(i - 5, i)} ‖(${(ms / 1000).toFixed(1)} s)‖ ${say(i, i + 4)}`;
    });
}

/**
 * Whether a suggested phrase appears in what he said: its words in order, with at most one
 * word missing (a dropped article) and at most two extra words in between. No AI.
 */
export function phraseUsed(text: string, phrase: string) {
  const said = expand(tokens(text));
  const want = expand(tokens(phrase.replace(/\.\.\.|…/g, " ")));
  if (want.length === 0) return false;
  const allowMissing = want.length >= 3 ? 1 : 0;
  const MAX_EXTRA = 2;
  // From every place a phrase could start: walk its words, each found within the words still
  // allowed in between; a word not found is skipped while the missing budget lasts.
  for (let start = 0; start < said.length; start++) {
    let k = start;
    let missing = 0;
    let extra = 0;
    let matched = 0;
    let ok = true;
    for (let j = 0; j < want.length; j++) {
      // The first word found starts the match; later words may come after a few extra ones.
      const reach = matched === 0 ? 0 : MAX_EXTRA - extra;
      let found = -1;
      for (let d = 0; d <= reach && k + d < said.length; d++) {
        if (said[k + d] === want[j]) {
          found = d;
          break;
        }
      }
      if (found >= 0) {
        extra += found;
        k += found + 1;
        matched++;
      } else if (missing < allowMissing) {
        missing++;
      } else {
        ok = false;
        break;
      }
    }
    if (ok && matched >= Math.min(2, want.length)) return true;
  }
  return false;
}

export function topicName(topic: MonologueTopic | MonologuePrompt["topic"]) {
  return topic === "interview" ? "Pohovor" : topic === "team" ? "Práce v týmu" : "Mix";
}
