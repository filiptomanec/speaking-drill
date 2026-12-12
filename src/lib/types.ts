import type { InputMode, Mode } from "./config";
import type { TranscriptWord } from "./transcription/types";

export type MeaningUnit = {
  /** who | what | when | negation | modality | politeness | condition | other */
  type: string;
  value: string;
};

export type Item = {
  id: string;
  mode: Mode;
  prompt: string;
  context: string;
  situation: string;
  communicative_function: string;
  grammar_target: string;
  level: number;
  meaning_units: MeaningUnit[];
  reference_answers: string[];
  target_phrase: string;
  tags: string[];
};

export type ErrorCategory =
  | "article"
  | "tense"
  | "preposition"
  | "word_order"
  | "agreement"
  | "wrong_word"
  | "collocation"
  | "czechism"
  | "missing_word"
  | "other";

export type Severity = "blocks_understanding" | "noticeable" | "cosmetic";
export type Meaning = "full" | "minor_shift" | "partial" | "wrong" | "no_answer";

export type GradeError = {
  span: string;
  category: ErrorCategory;
  severity: Severity;
  correction: string;
  explanation_cs: string;
};

export type Grade = {
  meaning: Meaning;
  meaning_note_cs: string;
  errors: GradeError[];
  naturalness: "natural" | "understandable_but_unnatural" | "awkward";
  /**
   * "Řekni to takhle": the one sentence the learner says again – his own answer corrected,
   * made natural only where needed (grader-v3+). Older grades lack it: use targetSentence().
   */
  target_sentence: string;
  natural_idiomatic: string;
  /** Legacy (grader-v1/v2), kept only so old stored grades still render. */
  minimal_correction?: string;
  /** Legacy (grader-v1/v2). */
  natural_simple?: string;
  phrase_to_remember: { phrase: string; explanation_cs: string };
  avoided_hard_part: boolean;
  avoided_note_cs: string;
};

export type AttemptMetrics = {
  firstWordLatencyMs: number | null;
  totalTimeMs: number | null;
  speechDurationMs: number | null;
  wordsPerMinute: number | null;
  msPerReferenceWord: number | null;
  pauseCount: number | null;
  longestPauseMs: number | null;
  fillerCount: number | null;
  /**
   * The prompt was already seen/heard in an earlier try that produced no stored attempt
   * (empty recording, error). Speed is then unreliable and never counts.
   */
  retried?: boolean;
};

export type TypingData = {
  firstKeyMs: number | null;
  totalMs: number;
  keystrokes: number;
  pasteBlocked: number;
};

export type SubmitAttemptBody = {
  sessionId: string;
  itemId: string;
  inputMode: InputMode;
  responseText: string;
  words?: TranscriptWord[] | null;
  /** ms from latency anchor (prompt shown / question audio ended) to recording start */
  recordingOffsetMs?: number | null;
  /** ms from prompt shown to the moment the user pressed Done (voice) */
  elapsedMs?: number | null;
  typing?: TypingData | null;
  /** See AttemptMetrics.retried. */
  retried?: boolean;
};

export type AttemptResult = {
  attemptId: string;
  passed: boolean | null;
  onTime: boolean | null;
  grade: Grade | null;
  gradingError: string | null;
  metrics: AttemptMetrics;
  isNewItem: boolean;
};
