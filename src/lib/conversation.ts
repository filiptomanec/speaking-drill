// "Rozhovor": a spoken conversation with an AI interviewer or colleague who asks follow-up
// questions about what he said. Feedback only at the end (it did not help during the talk in the
// studies). Shared by the server and the client: no server imports.
import { isFiller } from "./metrics";
import { takeMetrics, type TakeMetrics } from "./monologue";
import type { TranscriptWord } from "./transcription/types";

/** Answers in one conversation; the AI may close it after MIN_TURNS when its goals are covered. */
export const MAX_TURNS = 6;
export const MIN_TURNS = 4;
/** A forgotten recording stops on its own. */
export const MAX_ANSWER_MS = 90_000;

export const CONVERSATION_TOPICS = ["interview", "team", "mix"] as const;
export type ConversationTopic = (typeof CONVERSATION_TOPICS)[number];

export type Scenario = {
  id: string;
  topic: "interview" | "team";
  /** A key of SITUATION_CS. */
  situation: string;
  /** Shown to him: what kind of talk it is. */
  title_cs: string;
  /** Shown to him: who he talks to and what is going on (one or two sentences). */
  context_cs: string;
  /** For the model: who it plays. */
  role: string;
  /** For the model: what it wants to find out, in order. Also checked in the evaluation. */
  goals: string[];
  /** The same goals for him, in Czech (the result screen). */
  goals_cs: string[];
  /** The first question, fixed (no AI call to start). */
  opening: string;
};

/** What he sees of a scenario (the goals stay with the model and the evaluation). */
export type PublicScenario = Pick<Scenario, "id" | "topic" | "situation" | "title_cs" | "context_cs">;

/** Speed of one answer: the monologue metrics plus how long it took to start. */
export type TurnMetrics = TakeMetrics & {
  /** From the end of the question (the beep left out) to his first word: reacting is the point. */
  reactionMs: number | null;
};

export type Evaluation = {
  summary_cs: string;
  /** One per answer, in order. */
  answers: { answered: "yes" | "partly" | "no"; note_cs: string }[];
  /** One per scenario goal: did the other side learn it from him. */
  goals_covered: boolean[];
  /** His sentences said better (max 3). */
  fixes: { said: string; better: string; explanation_cs: string }[];
  /** Chunks for the next talk of this kind (2–3). */
  phrases: { phrase: string; use_cs: string }[];
};

export type ConversationSummary = {
  turns: number;
  medianReactionMs: number | null;
  medianWpm: number | null;
  midPausesPer100: number | null;
};

export type StartConversationResponse = { conversationId: string; scenario: PublicScenario; question: string; turn: number };

export type SubmitTurnResponse = {
  turn: number;
  metrics: TurnMetrics;
  /** The next question, or the closing line when `done`. */
  message: string;
  done: boolean;
};

export type FinishResponse = {
  evaluation: Evaluation | null;
  evaluationError: string | null;
  summary: ConversationSummary;
  /** Earlier finished conversations, oldest first (reaction and tempo). */
  history: ({ startedAt: string } & ConversationSummary)[];
  turns: { n: number; question: string; answer: string; metrics: TurnMetrics | null }[];
  goals: string[];
};

export function turnMetrics(words: TranscriptWord[], recordingOffsetMs: number | null): TurnMetrics {
  const base = takeMetrics(words);
  const first = words.find((w) => !isFiller(w.word));
  const reactionMs = first && recordingOffsetMs != null ? Math.max(0, Math.round(recordingOffsetMs + first.start * 1000)) : null;
  return { ...base, reactionMs };
}

function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The numbers of a whole conversation: medians over the answers, pauses over all words. */
export function summarize(metrics: TurnMetrics[]): ConversationSummary {
  const words = metrics.reduce((s, m) => s + m.wordCount, 0);
  const mid = metrics.reduce((s, m) => s + m.midPauseCount, 0);
  return {
    turns: metrics.length,
    medianReactionMs: median(metrics.map((m) => m.reactionMs).filter((v): v is number => v != null)),
    medianWpm: median(metrics.map((m) => m.wordsPerMinute).filter((v): v is number => v != null)),
    midPausesPer100: words >= 10 ? Math.round((mid / words) * 1000) / 10 : null,
  };
}

export function conversationTopicName(topic: ConversationTopic | Scenario["topic"]) {
  return topic === "interview" ? "Pohovor" : topic === "team" ? "Práce v týmu" : "Mix";
}
