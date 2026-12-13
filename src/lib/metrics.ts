// Speed metrics computed from raw timings, no AI involved.
import { ON_TIME, PAUSE_THRESHOLD_MS, type InputMode, type Mode } from "./config";
import type { TranscriptWord } from "./transcription/types";
import type { AttemptMetrics, TypingData } from "./types";

const FILLERS = new Set(["uh", "um", "uhm", "umm", "er", "erm", "ah", "eh", "hmm", "mm", "mhm"]);

export function normalizeWord(w: string) {
  return w.toLowerCase().replace(/[^a-z0-9']/g, "");
}

export function isFiller(w: string) {
  return FILLERS.has(normalizeWord(w));
}

export function countWords(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function speechMetrics(args: {
  words: TranscriptWord[];
  recordingOffsetMs: number;
  referenceWordCount: number;
  mode: Mode;
  pauseThresholdMs?: number;
}): AttemptMetrics {
  const { words, recordingOffsetMs, referenceWordCount, mode } = args;
  const threshold = args.pauseThresholdMs ?? PAUSE_THRESHOLD_MS;
  const content = words.filter((w) => !isFiller(w.word));
  const fillerCount = words.length - content.length;
  if (content.length === 0) {
    return {
      firstWordLatencyMs: null,
      totalTimeMs: null,
      speechDurationMs: null,
      wordsPerMinute: null,
      msPerReferenceWord: null,
      pauseCount: 0,
      longestPauseMs: 0,
      fillerCount,
    };
  }
  const first = content[0];
  const last = content[content.length - 1];
  // The offset can be slightly negative (the "speak now" beep is left out of it); a time never is.
  const firstWordLatencyMs = Math.max(0, Math.round(recordingOffsetMs + first.start * 1000));
  const totalTimeMs = Math.max(0, Math.round(recordingOffsetMs + last.end * 1000));
  const speechDurationMs = Math.max(1, Math.round((last.end - first.start) * 1000));

  let pauseCount = 0;
  let longestPauseMs = 0;
  for (let i = 1; i < words.length; i++) {
    const gap = (words[i].start - words[i - 1].end) * 1000;
    if (gap >= threshold) pauseCount++;
    longestPauseMs = Math.max(longestPauseMs, Math.round(gap));
  }

  const wordsPerMinute =
    content.length >= 3 ? Math.round((content.length / (speechDurationMs / 60000)) * 10) / 10 : null;
  const msPerReferenceWord =
    mode === "translation" && referenceWordCount > 0 ? Math.round(totalTimeMs / referenceWordCount) : null;

  return {
    firstWordLatencyMs,
    totalTimeMs,
    speechDurationMs,
    wordsPerMinute,
    msPerReferenceWord,
    pauseCount,
    longestPauseMs,
    fillerCount,
  };
}

export function typingMetrics(typing: TypingData, referenceWordCount: number, mode: Mode): AttemptMetrics {
  return {
    firstWordLatencyMs: typing.firstKeyMs,
    totalTimeMs: typing.totalMs,
    speechDurationMs: null,
    wordsPerMinute: null,
    msPerReferenceWord:
      mode === "translation" && referenceWordCount > 0 ? Math.round(typing.totalMs / referenceWordCount) : null,
    pauseCount: null,
    longestPauseMs: null,
    fillerCount: null,
  };
}

export function isOnTime(mode: Mode, inputMode: InputMode, m: AttemptMetrics): boolean | null {
  if (m.retried) return null;
  if (mode === "quick_answer") {
    if (m.firstWordLatencyMs == null) return null;
    return inputMode === "voice"
      ? m.firstWordLatencyMs <= ON_TIME.quickAnswerVoiceFirstWordMs
      : m.firstWordLatencyMs <= ON_TIME.quickAnswerTextFirstKeyMs;
  }
  if (m.msPerReferenceWord == null) return null;
  return inputMode === "voice"
    ? m.msPerReferenceWord <= ON_TIME.translationVoiceMsPerRefWord
    : m.msPerReferenceWord <= ON_TIME.translationTextMsPerRefWord;
}

/** Average word count of the reference answers. */
export function referenceWordCount(refs: string[]) {
  if (!refs.length) return 0;
  return Math.round(refs.reduce((s, r) => s + countWords(r), 0) / refs.length);
}

// --- Repeat check: transcript vs target sentence, no LLM ---------------------

export function tokens(text: string) {
  return text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, " ")
    .split(/[\s-]+/)
    .map(normalizeWord)
    .filter((t) => t && !FILLERS.has(t));
}

const CONTRACTIONS: Record<string, string[]> = {
  "won't": ["will", "not"],
  "can't": ["can", "not"],
  "don't": ["do", "not"],
  "doesn't": ["does", "not"],
  "didn't": ["did", "not"],
  "isn't": ["is", "not"],
  "aren't": ["are", "not"],
  "wasn't": ["was", "not"],
  "weren't": ["were", "not"],
  "haven't": ["have", "not"],
  "hasn't": ["has", "not"],
  "hadn't": ["had", "not"],
  "shouldn't": ["should", "not"],
  "wouldn't": ["would", "not"],
  "couldn't": ["could", "not"],
  "mustn't": ["must", "not"],
  "i'm": ["i", "am"],
  "you're": ["you", "are"],
  "we're": ["we", "are"],
  "they're": ["they", "are"],
  "it's": ["it", "is"],
  "that's": ["that", "is"],
  "there's": ["there", "is"],
  "let's": ["let", "us"],
  "i've": ["i", "have"],
  "we've": ["we", "have"],
  "you've": ["you", "have"],
  "they've": ["they", "have"],
  "i'll": ["i", "will"],
  "we'll": ["we", "will"],
  "you'll": ["you", "will"],
  "it'll": ["it", "will"],
  "i'd": ["i", "would"],
  "we'd": ["we", "would"],
  "it'd": ["it", "would"],
};

export function expand(ts: string[]) {
  return ts.flatMap((t) => CONTRACTIONS[t] ?? [t]);
}

function levenshtein(a: string[], b: string[]) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

export const REPEAT_PASS_SIMILARITY = 0.85;

export function repeatSimilarity(said: string, target: string) {
  const a = expand(tokens(said));
  const b = expand(tokens(target));
  if (b.length === 0) return 1;
  const dist = levenshtein(a, b);
  return Math.max(0, 1 - dist / Math.max(a.length, b.length));
}

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
