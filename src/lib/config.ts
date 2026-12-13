// Central configuration. Model ids and prompt versions live here so they can be
// swapped without touching call sites. Every attempt stores the values it used.

export const MODELS = {
  grader: process.env.GRADER_MODEL ?? "claude-sonnet-5-5",
  disputeGrader: process.env.DISPUTE_MODEL ?? "claude-opus-5-5",
  contentGenerator: process.env.CONTENT_MODEL ?? "claude-opus-5-5",
  /** "Rozhovor": the interviewer's next question (every answer waits for it, so: low effort). */
  interviewer: process.env.INTERVIEWER_MODEL ?? "claude-sonnet-5-5",
  transcriber: "deepgram/nova-3",
} as const;

export const GRADER_PROMPT_VERSION = "grader-v5";
export const CONTENT_PROMPT_VERSION = "content-v1";
/** "Třikrát rychleji": the coach after take 1 and the review after take 3. */
export const MONOLOGUE_PROMPT_VERSION = "monologue-v1";
/** "Rozhovor": the interviewer and the evaluation at the end. */
export const CONVERSATION_PROMPT_VERSION = "conversation-v1";

/** Safety net against a runaway loop: max gradings (incl. disputes and the AI calls of "Třikrát rychleji" and "Rozhovor") per day. */
export const DAILY_GRADE_LIMIT = Number(process.env.DAILY_GRADE_LIMIT ?? 300);

/** Longest answer the API accepts (a 90 s recording is well under 2 000 characters). */
export const MAX_RESPONSE_CHARS = 3000;

/** Same safety net for Deepgram: transcriptions (answers and repeats) per UTC day. */
export const DAILY_TRANSCRIBE_LIMIT = Number(process.env.DAILY_TRANSCRIBE_LIMIT ?? 600);

/** Voice that reads questions and target sentences aloud (Deepgram Aura-2, see their voice list). */
export const TTS_VOICE = process.env.TTS_VOICE ?? "aura-2-thalia-en";
/** Sentences read aloud per UTC day (each is one Deepgram request). */
export const DAILY_TTS_LIMIT = Number(process.env.DAILY_TTS_LIMIT ?? 600);
/** Longest text read aloud (a target sentence has at most about 30 words). */
export const MAX_TTS_CHARS = 500;

/**
 * Gap between two words' timestamps counted as a pause (raw word timings are stored).
 * Deepgram stretches a word's end over the silence after it, so a timestamp gap is about
 * 0.35–0.55 s shorter than the real silence (measured: 0.68 s → 0.24, 1.02 s → 0.48, 1.54 s → 1.20).
 * 350 ms of gap ≈ 0.75 s of real silence.
 */
export const PAUSE_THRESHOLD_MS = 350;

/** "Včas" thresholds. Raw timings are stored, so these can change later. */
export const ON_TIME = {
  // Quick answer: latency from end of question audio to first word.
  quickAnswerVoiceFirstWordMs: 3500,
  quickAnswerTextFirstKeyMs: 8000,
  // Translation: total time (incl. reading) per reference word.
  translationVoiceMsPerRefWord: 1200,
  translationTextMsPerRefWord: 3000,
} as const;

/** Rough average time one item takes, used to size a session. */
export const SECONDS_PER_ITEM = { quick_answer: 75, translation: 50 } as const;

/** A forgotten recording stops on its own (answers are 20–40 s). */
export const MAX_RECORDING_MS = 90_000;
/** Same for the "say it correctly again" step. */
export const MAX_REPEAT_RECORDING_MS = 45_000;

export const SESSION_MINUTES = [5, 10, 20, 30] as const;
export type SessionMinutes = (typeof SESSION_MINUTES)[number];

export type Mode = "quick_answer" | "translation";
export type InputMode = "voice" | "text";

/** Jargon passed to Deepgram keyterm prompting. */
export const KEYTERMS = [
  "RTK Query",
  "Redux Toolkit",
  "Nx",
  "monorepo",
  "React Native",
  "Expo",
  "TypeScript",
  "Next.js",
  "Figma",
  "Jira",
  "standup",
  "pull request",
  "code review",
  "backend",
  "frontend",
  "API",
  "endpoint",
  "Maestro",
  "Jest",
  "sprint",
  "product owner",
  "deployment",
  "hotfix",
  "regression",
  "refactor",
];
