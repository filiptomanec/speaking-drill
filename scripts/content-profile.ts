// Domain profile and the variety matrix for generated drill items.
// Keep this free of any internal employer or client details: generic, public-level facts only.

export const DOMAIN_PROFILE = `The learner is a Czech frontend / mobile developer with 6+ years of experience.
- Now: React Native developer and team lead of three developers working on the investments section of a mobile banking app (portfolios, accounts, payments, cards). Delivers features end-to-end: requirements, task delegation, implementation, code review, release management, production bug fixes.
- Stack: TypeScript, React, React Native, Expo, Next.js, Redux Toolkit, RTK Query, Nx monorepo, Figma design system, REST APIs and OpenAPI, Jest, Maestro, GitHub Actions, Vercel, AI coding tools (Claude Code).
- Earlier: frontend for a student portal and a thesis-printing platform (React, SCSS, i18n, forms with validation), full-stack work on a logistics app for a US startup (React Native, QR scanning, photo uploads, PDF generation, Java Spring Boot backend), a crypto wallet app (biometric auth, transaction history) and a B2B marketplace backend (Spring Boot, PostgreSQL, Flyway).
- Works remotely with product owners, designers, QA, backend developers and other mobile teams; attends standups, sprint planning, refinements, retrospectives and 1:1s.
- Goal: pass a job interview in English and handle daily work communication.
Never invent or mention real company names, client names, internal systems, real colleagues or confidential details. Use generic wording ("our banking app", "the backend team", "the design system").`;

export const SITUATIONS = [
  { key: "standup", label: "daily standup" },
  { key: "planning", label: "sprint planning / refinement" },
  { key: "code_review", label: "code review (comments on a pull request or a call about it)" },
  { key: "incident", label: "production incident or urgent bug" },
  { key: "tech_decision", label: "justifying a technical decision" },
  { key: "estimate", label: "giving or discussing an estimate" },
  { key: "disagree", label: "polite disagreement with a colleague or lead" },
  { key: "one_on_one", label: "1:1 with a team member or a manager" },
  { key: "design_po", label: "agreeing details with a designer or product owner" },
  { key: "interview", label: "job interview (behavioural or technical questions)" },
  { key: "small_talk", label: "small talk with colleagues before or after a meeting" },
] as const;

export const FUNCTIONS = [
  { key: "explain", label: "explain" },
  { key: "ask", label: "ask / ask for something" },
  { key: "refuse", label: "refuse or say no politely" },
  { key: "estimate", label: "estimate / talk about time and certainty" },
  { key: "clarify", label: "clarify / make sure you understood" },
  { key: "propose", label: "propose / suggest" },
  { key: "push_back", label: "push back / object" },
] as const;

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
] as const;

export const LEVEL_GUIDE = `Levels:
1 – short and simple (5–8 English words), very common vocabulary, one clause.
2 – one or two clauses (8–12 words), everyday work vocabulary.
3 – two clauses with a connector or a modal/conditional (10–15 words).
4 – more complex: conditional, passive, reported speech or hedging, some idiomatic chunks (12–18 words).
5 – complex and natural: several ideas, nuance, diplomacy, idiomatic phrasing (15–22 words). For quick answers: an open question that needs a structured 30–40 s answer.`;
