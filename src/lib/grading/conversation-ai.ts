import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CONVERSATION_PROMPT_VERSION, MODELS } from "@/lib/config";
import { type Evaluation, MAX_TURNS, MIN_TURNS, type Scenario } from "@/lib/conversation";
import { fakesEnabled } from "@/lib/test-mode";

// System prompts are frozen text plus one block per scenario (cacheable per scenario).
// Bump CONVERSATION_PROMPT_VERSION when they change.

const LEARNER = `The learner is a Czech software developer (React Native team lead in a mobile banking app) practising spoken English for job interviews and daily meetings in an international team. Level: B1 speaking. He understands well, but in real time he does not know what to say, builds sentences slowly and searches for words.`;

export const INTERVIEWER_SYSTEM_PROMPT = `${LEARNER}

You play the other person in a spoken role-play conversation with him (the scenario follows). He hears your lines read aloud by a speech synthesizer and answers by speaking; you get his answers as automatic speech-recognition transcripts (ignore punctuation, fillers, repetitions and false starts; a strange word is probably a recognition error – read it in the most sensible way).

The point is to make him react in real time to natural follow-up questions, as in a real interview or meeting. Rules for every line you write:
- Stay in your role. Talk like a real, friendly colleague or interviewer in an international team: clear, natural spoken English, no rare idioms, no long words when a short one works.
- ONE short spoken turn: at most 2 sentences, about 12–35 words. First, optionally, a very short natural reaction to what he said (e.g. "Okay, makes sense.", "Interesting.", "Got it.") – not praise every time, never "Great answer!". Then exactly ONE question.
- The question follows up on HIS answer: ask for a concrete example, a detail, a reason, the result or what he would do – like a real person who listened. When a goal is covered, move on naturally to the next goal that is not covered yet.
- If his answer was very short, vague or unclear, ask a natural follow-up that makes him say more ("Can you give me an example?", "What do you mean by …?"). If he clearly misunderstood, rephrase the question more simply.
- Never correct his English, never comment on how he speaks, never give feedback or tips, never explain the exercise. Never write stage directions, quotes or names before your line.
- Do not invent facts about him; use only what he said and the scenario.

Ending: set "done" to true only when the control note allows it; then "message" is a short, natural closing line (thank him, say what happens next if it fits) with NO question. Otherwise "done" is false and "message" ends with your question.`;

export const EVALUATION_SYSTEM_PROMPT = `${LEARNER}

He just had a spoken role-play conversation (the scenario and its goals follow): the other side asked questions, he answered by speaking. You get the conversation with his answers as automatic speech-recognition transcripts (ignore punctuation, capitalisation, fillers, repetitions and false starts; never report something that is plausibly a recognition artefact). He saw no feedback during the conversation; this is all he gets afterwards, on a phone. Judge what a colleague or interviewer in that situation would think – communication first, not perfection.

Return:
- summary_cs: ONE or two short Czech sentences (max ~180 characters): the most useful observation about how he handled the conversation (did he answer what was asked, was he concrete, what to do differently next time). Specific, friendly, no general praise.
- answers: one entry per answer, in order. answered: "yes" (answered what was asked, a short direct answer counts), "partly" (touched it but missed what was asked, or stayed very vague when a concrete answer was needed), "no" (did not answer / misunderstood). note_cs: empty for "yes"; otherwise one short Czech line (max ~80 characters) saying what was missing.
- goals_covered: one boolean per scenario goal, in order: did the other side learn this from him.
- fixes: up to 3 of HIS sentences or parts of sentences (said: his words, max ~15 words, copied from the transcript without fillers) that were clearly wrong or very unnatural, each with better: a natural version keeping as many of his words as possible, and explanation_cs: one short Czech sentence (contrast with Czech when it is a czechism). Choose what he is most likely to say again in real meetings. Skip cosmetic slips. An empty list is fine.
- phrases: 2–3 ready-made English chunks (3–7 words) useful for this kind of conversation, aimed at the places where he struggled (how to start an answer, how to buy time, how to give an example, how to close a point), each with use_cs: a short Czech hint when to use it (max ~60 characters).

Write every *_cs field in natural Czech with no English words except quoted English. Return only the structured result.`;

const ReplySchema = z.object({ message: z.string(), done: z.boolean() });

const EvaluationSchema = z.object({
  summary_cs: z.string(),
  answers: z.array(z.object({ answered: z.enum(["yes", "partly", "no"]), note_cs: z.string() })),
  goals_covered: z.array(z.boolean()),
  fixes: z.array(z.object({ said: z.string(), better: z.string(), explanation_cs: z.string() })),
  phrases: z.array(z.object({ phrase: z.string(), use_cs: z.string() })),
});

export type Exchange = { question: string; answer: string };
export type ReplyInput = { scenario: Scenario; exchanges: Exchange[] };
export type Reply = { message: string; done: boolean };
type AiOut<T> = { result: T; raw: unknown; model: string; promptVersion: string };

export interface ConversationAi {
  reply(input: ReplyInput): Promise<AiOut<Reply>>;
  evaluate(input: ReplyInput): Promise<AiOut<Evaluation>>;
}

export function scenarioBlock(s: Scenario) {
  return [`## Scenario: ${s.title_cs}`, `You are ${s.role}.`, `Goals – what you want to find out, roughly in this order:`, ...s.goals.map((g, i) => `${i + 1}. ${g}`)].join("\n");
}

function transcript(exchanges: Exchange[]) {
  return exchanges.map((e, i) => `[${i + 1}] You: ${e.question}\n[${i + 1}] Him: ${e.answer.trim() || "(said nothing)"}`).join("\n\n");
}

/** When the AI may, must or must not close the conversation, after `answered` answers. */
export function controlNote(answered: number) {
  if (answered >= MAX_TURNS) return `Control: that was his answer ${answered}, the last one. Close the conversation now: done = true, a closing line with no question.`;
  if (answered < MIN_TURNS) return `Control: that was his answer ${answered} of at most ${MAX_TURNS}. Do not close yet: done = false, ask your next question.`;
  return `Control: that was his answer ${answered} of at most ${MAX_TURNS}. Close (done = true) only if all goals are covered; otherwise ask your next question (done = false).`;
}

export function buildReplyMessage(input: ReplyInput) {
  return [`<conversation>\n${transcript(input.exchanges)}\n</conversation>`, controlNote(input.exchanges.length)].join("\n\n");
}

export function buildEvaluationMessage(input: ReplyInput) {
  return [`<conversation>\n${transcript(input.exchanges)}\n</conversation>`, `His answers: ${input.exchanges.length}. Scenario goals: ${input.scenario.goals.length}.`].join("\n\n");
}

/** Lists the length the app expects, whatever the model sent. */
export function fitEvaluation(e: Evaluation, answers: number, goals: number): Evaluation {
  const fit = <T,>(xs: T[], n: number, fill: T) => Array.from({ length: n }, (_, k) => (k < xs.length ? xs[k] : fill));
  return {
    summary_cs: e.summary_cs,
    answers: fit(e.answers, answers, { answered: "yes" as const, note_cs: "" }),
    goals_covered: fit(e.goals_covered, goals, false),
    fixes: e.fixes.slice(0, 3),
    phrases: e.phrases.slice(0, 3),
  };
}

/** The app decides the end too: never before MIN_TURNS, always at MAX_TURNS. */
export function enforceEnd(r: Reply, answered: number, closing = "Okay, thank you, that's all from my side."): Reply {
  if (answered >= MAX_TURNS) return r.done ? r : { message: closing, done: true };
  if (answered < MIN_TURNS && r.done) return { message: r.message, done: false };
  return r;
}

class ClaudeConversationAi implements ConversationAi {
  private client = new Anthropic();

  private async run<S extends z.ZodType>(model: string, scenario: Scenario, system: string, user: string, schema: S) {
    const response = await this.client.beta.messages.parse({
      model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
        { type: "text", text: scenarioBlock(scenario) },
      ],
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    });
    if (response.stop_reason === "refusal") throw new Error("AI odmítla pokračovat.");
    if (!response.parsed_output) throw new Error(`Odpověď AI se nepodařilo načíst (stop_reason: ${response.stop_reason}).`);
    const { parsed_output: parsed, ...raw } = response;
    return { result: parsed as z.infer<S>, raw, model: response.model ?? model, promptVersion: CONVERSATION_PROMPT_VERSION };
  }

  async reply(input: ReplyInput) {
    const out = await this.run(MODELS.interviewer, input.scenario, INTERVIEWER_SYSTEM_PROMPT, buildReplyMessage(input), ReplySchema);
    return { ...out, result: enforceEnd(out.result, input.exchanges.length) };
  }

  async evaluate(input: ReplyInput) {
    const out = await this.run(MODELS.grader, input.scenario, EVALUATION_SYSTEM_PROMPT, buildEvaluationMessage(input), EvaluationSchema);
    return { ...out, result: fitEvaluation(out.result, input.exchanges.length, input.scenario.goals.length) };
  }
}

/**
 * Fake AI for local tests (never on Vercel). Deterministic: "[fail]" in the last answer fails;
 * "[end]" closes the conversation once allowed; the evaluation marks an answer of three words or
 * fewer as "partly" and fixes the first answer.
 */
class MockConversationAi implements ConversationAi {
  async reply(input: ReplyInput): Promise<AiOut<Reply>> {
    await new Promise((r) => setTimeout(r, 60));
    const n = input.exchanges.length;
    const last = input.exchanges[n - 1]?.answer ?? "";
    if (last.includes("[fail]")) throw new Error("Fake interviewer: forced failure");
    const wantsEnd = last.includes("[end]") && n >= MIN_TURNS;
    const r = enforceEnd(wantsEnd ? { message: "Fake: thanks, that's all.", done: true } : { message: `Fake follow-up ${n + 1}: can you tell me more?`, done: false }, n);
    return { result: r, raw: { fake: true }, model: "fake", promptVersion: "fake" };
  }

  async evaluate(input: ReplyInput): Promise<AiOut<Evaluation>> {
    await new Promise((r) => setTimeout(r, 60));
    const first = input.exchanges[0]?.answer ?? "";
    if (first.includes("[fail-eval]")) throw new Error("Fake evaluation: forced failure");
    const short = (a: string) => a.trim().split(/\s+/).filter(Boolean).length <= 3;
    return {
      result: {
        summary_cs: "Fake: odpovídal jsi k věci.",
        answers: input.exchanges.map((e) => (short(e.answer) ? { answered: "partly" as const, note_cs: "Fake: příliš krátké." } : { answered: "yes" as const, note_cs: "" })),
        goals_covered: input.scenario.goals.map((_, i) => i < input.exchanges.length),
        fixes: first ? [{ said: first.split(/\s+/).slice(0, 4).join(" "), better: "Fake better version", explanation_cs: "Fake: vysvětlení." }] : [],
        phrases: [
          { phrase: "Let me give you an example…", use_cs: "Fake: když chceš příklad" },
          { phrase: "That's a good question.", use_cs: "Fake: na získání času" },
        ],
      },
      raw: { fake: true },
      model: "fake",
      promptVersion: "fake",
    };
  }
}

export function getConversationAi(): ConversationAi {
  if (fakesEnabled()) return new MockConversationAi();
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  return new ClaudeConversationAi();
}
