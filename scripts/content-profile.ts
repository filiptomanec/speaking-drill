// Domain profile and the variety matrix for generated drill items.
// Keep this free of any internal employer or client details: generic, public-level facts only.

/** Stamped on every generated row. v2: short spoken sentences, hard word limits, topics, post-checks. */
export const GENERATOR_PROMPT_VERSION = "content-v2";

export const DOMAIN_PROFILE = `The learner is a Czech frontend / mobile developer with 6+ years of experience.
- Now: React Native developer and team lead of three developers working on the investments section of a mobile banking app (portfolios, accounts, payments, cards). Delivers features end-to-end: requirements, task delegation, implementation, code review, release management, production bug fixes.
- Stack: TypeScript, React, React Native, Expo, Next.js, Redux Toolkit, RTK Query, Nx monorepo, Figma design system, REST APIs and OpenAPI, Jest, Maestro, GitHub Actions, Vercel, AI coding tools (Claude Code).
- Earlier: frontend for a student portal and a thesis-printing platform (React, SCSS, i18n, forms with validation), full-stack work on a logistics app for a US startup (React Native, QR scanning, photo uploads, PDF generation, Java Spring Boot backend), a crypto wallet app (biometric auth, transaction history) and a B2B marketplace backend (Spring Boot, PostgreSQL, Flyway).
- Works remotely with product owners, designers, QA, backend developers and other mobile teams; attends standups, sprint planning, refinements, retrospectives and 1:1s.
- Goal: pass a job interview in English and handle daily work communication.
Never invent or mention real company names, client names, internal systems, real colleagues or confidential details. Use generic wording ("our banking app", "the backend team", "the design system").`;

export type Mode = "quick_answer" | "translation";
/** casual = with a colleague; neutral = a meeting with other roles; formal = job interview. */
export type Register = "casual" | "neutral" | "formal";

export const FUNCTIONS = [
  { key: "explain", label: "explain or report something" },
  { key: "ask", label: "ask / ask for something" },
  { key: "refuse", label: "refuse or say no politely" },
  { key: "estimate", label: "estimate / talk about time and certainty" },
  { key: "clarify", label: "clarify / make sure you understood" },
  { key: "propose", label: "propose / suggest" },
  { key: "push_back", label: "push back / object" },
  { key: "agree", label: "agree or react briefly (yeah, that makes sense / sounds good / good point)" },
  { key: "summarize", label: "sum up and name the next steps (who does what)" },
  { key: "feedback", label: "give feedback or praise" },
  { key: "apologize", label: "apologise briefly and move on" },
  { key: "buy_time", label: "buy time or repair a misunderstanding (say that again / let me think / do you mean… / I can't think of the word)" },
  { key: "introduce", label: "talk about yourself (experience, role, motivation)" },
  { key: "thank", label: "thank someone or say goodbye" },
] as const;
export type FunctionKey = (typeof FUNCTIONS)[number]["key"];

/** A subtype of a situation. `modes` / `functions` narrow what the situation allows. */
export type Topic = { key: string; label: string; modes?: readonly Mode[]; functions?: readonly FunctionKey[] };
export type Situation = {
  key: string;
  label: string;
  register: Register;
  /** Relative share of a run. The job interview gets 20–25 %. */
  weight: number;
  functions: readonly FunctionKey[];
  topics: readonly Topic[];
};

// The keys are stored in items.situation. Refusing and pushing back are offered in only a few
// situations on purpose: they made up 29 % of the first set, real meetings have far less.
export const SITUATIONS: readonly Situation[] = [
  {
    key: "standup",
    label: "daily standup",
    register: "casual",
    weight: 8,
    functions: ["explain", "ask", "estimate"],
    topics: [
      { key: "standup-status", label: "what you did yesterday and what you are doing today" },
      { key: "standup-blocked", label: "being blocked or waiting for someone" },
      { key: "standup-help", label: "asking for help or offering it", functions: ["ask", "propose"] },
      { key: "standup-reaction", label: "a short reaction to a colleague's update", functions: ["agree", "thank"] },
    ],
  },
  {
    key: "planning",
    label: "sprint planning / refinement",
    register: "neutral",
    weight: 6,
    functions: ["ask", "estimate", "propose", "clarify", "agree"],
    topics: [
      { key: "planning-scope", label: "what a ticket includes and what it does not" },
      { key: "planning-split", label: "splitting a big task into smaller ones" },
      { key: "planning-priority", label: "what to do first", functions: ["ask", "propose", "push_back", "agree"] },
      { key: "planning-owner", label: "who takes which task", functions: ["ask", "propose", "agree"] },
    ],
  },
  {
    key: "code_review",
    label: "code review, discussed on a call or in person",
    register: "casual",
    weight: 6,
    functions: ["explain", "ask", "propose", "clarify"],
    topics: [
      { key: "review-why", label: "asking or explaining why something was done this way" },
      { key: "review-change", label: "suggesting one small change", functions: ["propose", "ask"] },
      { key: "review-praise", label: "saying that a solution is good", functions: ["feedback", "agree"] },
      { key: "review-request", label: "asking someone to review or merge your pull request", functions: ["ask", "thank"] },
    ],
  },
  {
    key: "incident",
    label: "production incident or urgent bug",
    register: "neutral",
    weight: 5,
    functions: ["explain", "ask", "estimate"],
    topics: [
      { key: "incident-what", label: "saying what is broken and who it affects" },
      { key: "incident-action", label: "what you are doing about it right now" },
      { key: "incident-escalate", label: "telling a manager or another team that you need them", functions: ["ask", "explain"] },
      { key: "incident-fixed", label: "saying that it is fixed and what happens next", functions: ["explain", "summarize", "apologize"] },
    ],
  },
  {
    key: "estimate",
    label: "giving or discussing an estimate",
    register: "neutral",
    weight: 4,
    functions: ["estimate", "ask", "clarify"],
    topics: [
      { key: "estimate-rough", label: "a rough estimate and how sure you are" },
      { key: "estimate-depends", label: "what the estimate depends on" },
      { key: "estimate-more-time", label: "saying that you need more time", functions: ["estimate", "explain", "refuse"] },
    ],
  },
  {
    key: "tech_decision",
    label: "justifying a technical decision",
    register: "neutral",
    weight: 4,
    functions: ["explain", "propose", "ask", "agree"],
    topics: [
      { key: "decision-reason", label: "why you chose something, with one reason" },
      { key: "decision-compare", label: "comparing two options in simple words" },
      { key: "decision-plain", label: "explaining a technical thing to a non-technical person", functions: ["explain"] },
    ],
  },
  {
    key: "disagree",
    label: "polite disagreement with a colleague or lead",
    register: "neutral",
    weight: 4,
    functions: ["push_back", "propose"],
    topics: [
      { key: "disagree-short", label: "a short disagreement in the first person with one reason" },
      { key: "disagree-no", label: "saying no to extra work", functions: ["refuse"] },
      { key: "disagree-alternative", label: "offering another way instead", functions: ["propose"] },
    ],
  },
  {
    key: "one_on_one",
    label: "1:1 with a team member or a manager",
    register: "neutral",
    weight: 6,
    functions: ["explain", "ask", "propose"],
    topics: [
      { key: "1on1-workload", label: "your workload: too much, fine, what could move" },
      { key: "1on1-growth", label: "what you want to learn or do next" },
      { key: "1on1-checkin", label: "asking a team member how things are going", functions: ["ask", "feedback"] },
      { key: "1on1-time-off", label: "holiday, a day off, when you are not available", functions: ["ask", "explain"] },
    ],
  },
  {
    key: "design_po",
    label: "agreeing details with a designer or product owner",
    register: "neutral",
    weight: 4,
    functions: ["ask", "clarify", "propose", "agree"],
    topics: [
      { key: "design-missing", label: "a detail that is missing in the design" },
      { key: "design-edge-case", label: "an edge case: empty state, error, slow network" },
      { key: "design-scope", label: "what is in this release and what is not", functions: ["ask", "clarify", "refuse", "agree"] },
    ],
  },
  {
    key: "interview",
    label: "job interview for a frontend / React Native role",
    register: "formal",
    weight: 24,
    functions: ["explain", "introduce"],
    topics: [
      {
        key: "interview-intro",
        label: "introducing yourself and your motivation (tell me about yourself, why a new job, what you are looking for next)",
        functions: ["introduce"],
      },
      {
        key: "interview-behavioural",
        label:
          "a behavioural question about a real past situation (a disagreement with a colleague or a manager, a mistake and what you learned, feedback you got, a tight deadline, something you are proud of, a weakness)",
        modes: ["quick_answer"],
        functions: ["explain"],
      },
      {
        key: "interview-leading",
        label: "leading a small team (team size and your role, giving feedback, onboarding a new developer, delegating, code review habits)",
      },
      {
        key: "interview-tech",
        label:
          "a short technical question about his stack (long lists in React Native, server state, an OTA update vs a store release, storing tokens in a mobile app, testing, TypeScript, performance)",
        modes: ["quick_answer"],
        functions: ["explain"],
      },
      {
        key: "interview-practical",
        label: "practical matters (notice period, when you could start, salary expectations, remote work, working hours)",
        functions: ["explain"],
      },
      {
        key: "interview-questions",
        label: "a question the candidate asks the company (team size, how often they release, how the team works, next steps)",
        modes: ["translation"],
        functions: ["ask"],
      },
      {
        key: "interview-repair",
        label: "not understanding the question or needing a moment to think",
        modes: ["translation"],
        functions: ["buy_time", "clarify"],
      },
    ],
  },
  {
    key: "small_talk",
    label: "small talk with colleagues before or after a meeting",
    register: "casual",
    weight: 7,
    functions: ["ask", "explain"],
    topics: [
      { key: "smalltalk-weekend", label: "the weekend: plans or how it was" },
      { key: "smalltalk-holiday", label: "a holiday or time off" },
      { key: "smalltalk-health", label: "being ill, tired or back after an illness" },
      { key: "smalltalk-news", label: "a colleague's news (a new flat, a baby, moving, a new hobby)", functions: ["ask", "agree"] },
      { key: "smalltalk-goodbye", label: "saying goodbye at the end of the day or before a holiday", functions: ["thank"] },
    ],
  },
  {
    key: "call",
    label: "the mechanics of a video call",
    register: "casual",
    weight: 12,
    functions: ["ask", "explain"],
    topics: [
      { key: "call-tech", label: "sound, camera or screen sharing (you're on mute, can you see my screen, I got disconnected)", functions: ["ask", "explain", "apologize"] },
      { key: "call-turns", label: "taking or giving the floor (sorry, go ahead / can I add something / let me finish)", functions: ["apologize", "ask", "propose"] },
      { key: "call-time", label: "time and moving on (five minutes left, let's move on, let's take this offline, I have to drop)", functions: ["propose", "explain"] },
      { key: "call-repeat", label: "asking someone to repeat or slow down, or checking that you understood", modes: ["translation"], functions: ["buy_time", "clarify"] },
      { key: "call-think", label: "needing a moment, not knowing the word or the answer (let me think, I don't know but I'll find out)", modes: ["translation"], functions: ["buy_time"] },
      { key: "call-join", label: "joining late, leaving early, starting or ending the meeting", functions: ["apologize", "explain", "thank"] },
      { key: "call-react", label: "a short reaction while someone else is talking (yeah, that makes sense / sounds good / good point / exactly)", functions: ["agree"] },
    ],
  },
  {
    key: "recap",
    label: "summing up and agreeing the next steps at the end of a meeting",
    register: "neutral",
    weight: 5,
    functions: ["summarize", "ask", "agree"],
    topics: [
      { key: "recap-tasks", label: "who does what after the meeting" },
      { key: "recap-decision", label: "what was decided" },
      { key: "recap-check", label: "checking that everyone agrees or that nothing is missing", functions: ["ask", "clarify", "agree"] },
      { key: "recap-follow-up", label: "saying that you will follow up later", functions: ["propose", "explain"] },
    ],
  },
  {
    key: "retro",
    label: "sprint retrospective",
    register: "casual",
    weight: 4,
    functions: ["explain", "propose", "agree"],
    topics: [
      { key: "retro-good", label: "what went well this sprint", functions: ["explain", "feedback"] },
      { key: "retro-bad", label: "what did not go well" },
      { key: "retro-change", label: "one thing to try in the next sprint", functions: ["propose", "agree"] },
      { key: "retro-thanks", label: "thanking or praising a teammate", functions: ["thank", "feedback"] },
    ],
  },
  {
    key: "demo",
    label: "sprint demo: showing a feature to stakeholders",
    register: "neutral",
    weight: 4,
    functions: ["explain", "ask"],
    topics: [
      { key: "demo-show", label: "showing what is new" },
      { key: "demo-not-done", label: "saying what is not finished yet" },
      { key: "demo-question", label: "a question from a non-technical person", functions: ["explain", "clarify", "buy_time"] },
      { key: "demo-problem", label: "something does not work during the demo", functions: ["apologize", "explain"] },
    ],
  },
  {
    key: "onboarding",
    label: "helping a new developer get started",
    register: "casual",
    weight: 3,
    functions: ["explain", "ask", "propose"],
    topics: [
      { key: "onboarding-setup", label: "the first day: access, setup, running the app" },
      { key: "onboarding-where", label: "where to find things and who to ask" },
      { key: "onboarding-first-task", label: "the first task" },
      { key: "onboarding-checkin", label: "checking how the new person is doing", functions: ["ask", "feedback"] },
    ],
  },
  {
    key: "feedback",
    label: "feedback and praise in the team",
    register: "neutral",
    weight: 4,
    functions: ["feedback", "ask"],
    topics: [
      { key: "feedback-praise", label: "praising a specific piece of work", functions: ["feedback", "thank"] },
      { key: "feedback-improve", label: "one small thing to improve, said kindly", functions: ["feedback", "propose"] },
      { key: "feedback-ask", label: "asking for feedback on your own work", functions: ["ask"] },
      { key: "feedback-react", label: "reacting to feedback you got", functions: ["agree", "thank", "clarify"] },
    ],
  },
];

/** A label the model picks AFTER writing the sentence. The sentence is never bent to fit one. */
export const GRAMMAR_TARGETS = [
  "present perfect vs past simple (already, yet, just, since, for)",
  "future: will / going to / present continuous for plans",
  "first conditional (if / unless + present, will)",
  "second conditional (would, could)",
  "modal verbs of obligation: have to / don't have to / must / mustn't / should",
  "modal verbs of possibility: might / could / may / can't be",
  "articles a / an / the / zero article",
  "prepositions of time: by / until / in / on / at / within",
  "polite requests: could you / would you mind / is there any chance",
  "passive voice (was deployed, has been fixed, is being reviewed)",
  "indirect questions (do you know when..., could you tell me whether...)",
  "comparatives and superlatives",
  "phrasal verbs common at work (roll back, look into, push back, follow up, come up with)",
  "reported speech (she said that..., they asked whether...)",
  "gerund vs infinitive (suggest doing, decide to do, avoid doing)",
  "present continuous for ongoing work (I'm working on, we're still waiting for)",
  "past continuous and past perfect for telling a story",
  "quantifiers (a few, a little, most of, none of, enough)",
  "linking words (although, however, so that, in case, as long as)",
  "softening and hedging (I'm not sure that..., it seems, I'd rather...)",
  "present simple for facts and routines",
  "past simple for finished work",
  "question forms (do / did / can / could / what / how)",
  "fixed everyday phrases (no special grammar)",
] as const;

/**
 * Hard word limits, index = level - 1. The generator script counts words after generation and
 * throws away anything longer. Translation has no level 5; quick-answer level 5 is an open
 * interview question.
 */
export const LIMITS: Record<Mode, { prompt: readonly number[]; reference: readonly number[] }> = {
  translation: { prompt: [8, 12, 15, 18], reference: [8, 12, 15, 18] },
  quick_answer: { prompt: [10, 12, 15, 20, 20], reference: [20, 30, 40, 50, 60] },
};

/** Share of each level in a run. Override with `--levels 1:5,2:4,3:1`. Levels 4–5 are off by default. */
export const LEVEL_WEIGHTS: Record<number, number> = { 1: 5, 2: 4, 3: 1 };

export const LEVEL_GUIDE = `Levels. A higher level means finer wording, never a longer sentence than the word limit in the request.
1 – one short clause, the most common words. Fixed everyday phrases are welcome ("You're on mute.").
2 – one or two short clauses joined by and / but / so / because, everyday work vocabulary.
3 – two clauses; may use a modal, a simple condition or a polite softener.
4 – a finer point: a hedge, a condition or a contrast. Two short sentences are better than one long one.
5 – quick answers only: an open job-interview question that needs a short structured answer.`;

/** Chunks that are among the most frequent in real meeting transcripts. */
export const PREFERRED_CHUNKS = [
  "I think",
  "I don't think",
  "I don't know if",
  "I guess",
  "I'm not sure",
  "at the moment",
  "a couple of",
  "a lot of",
  "we need to",
  "So, …",
  "Yeah, so …",
  "Sorry, go ahead.",
  "Let's take it offline.",
  "That makes sense.",
  "Sounds good.",
];

/** Motifs the first 300 items repeated too often. The model is asked to stay away from them. */
export const OVERUSED_MOTIFS = [
  "adding one more thing to a sprint that is already full",
  "skipping tests or code review to save time",
  "waiting for the backend team's API or endpoint",
  "\"how long will it take and how sure are you\"",
  "justifying RTK Query or Redux Toolkit",
  "hiding something behind a feature flag",
  "arguing for or against adding a new library",
  "the portfolio chart",
  "card limits",
  "rolling back a release",
];

/** Rejected by the script wherever they appear in an English prompt or reference. */
export const BANNED_SLANG = /\b(reckon|ballpark\w*)\b|rain on \S+ parade/i;
/** A quick-answer prompt is what the other person says, not a description of a scenario. */
export const BANNED_PROMPT_FRAMES = /\bhow would you (respond|react|reply|answer)\b|\bwhat would you say\b|^\s*(imagine|suppose)\b/i;
/** Written-style linkers; allowed only in the formal register. */
export const WRITTEN_LINKERS = /\b(although|however|nevertheless|furthermore|moreover)\b/i;
/** The context line must describe a spoken situation. */
export const WRITTEN_CONTEXT = /slack|e-?mail|(?<!\p{L})chat|komentář|(?<!\p{L})(píš|napiš|napsa)/iu;
