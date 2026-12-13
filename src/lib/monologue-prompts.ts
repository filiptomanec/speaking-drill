import type { MonologuePrompt } from "./monologue";

/**
 * Open questions for "Třikrát rychleji": each needs 45–90 s of connected speech. Written for
 * the learner's profile (React Native team lead, investments in a mobile banking app) in
 * generic wording: no company, client or colleague names. Ids are stored with each round:
 * never reuse or rename one, add new ones instead.
 */
export const MONOLOGUE_PROMPTS: readonly MonologuePrompt[] = [
  // --- job interview ------------------------------------------------------------------------
  { id: "iv-about-you", topic: "interview", situation: "interview", prompt: "Tell me about yourself and your current role." },
  { id: "iv-proud-project", topic: "interview", situation: "interview", prompt: "Tell me about a project you're proud of. What was your part in it?" },
  { id: "iv-hard-bug", topic: "interview", situation: "interview", prompt: "Describe the most difficult bug you've fixed. How did you find the cause?" },
  { id: "iv-why-leave", topic: "interview", situation: "interview", prompt: "Why are you looking for a new job, and what do you want from your next role?" },
  { id: "iv-team-lead", topic: "interview", situation: "interview", prompt: "What does your work as a team lead look like on a normal week?" },
  { id: "iv-disagreement", topic: "interview", situation: "interview", prompt: "Tell me about a time you disagreed with a colleague or a product owner. What happened?" },
  { id: "iv-mistake", topic: "interview", situation: "interview", prompt: "Tell me about a mistake you made at work and what you learned from it." },
  { id: "iv-rn-vs-native", topic: "interview", situation: "interview", prompt: "When would you choose React Native, and when would you go fully native?" },
  { id: "iv-state", topic: "interview", situation: "interview", prompt: "How do you manage state and data fetching in a large React Native app?" },
  { id: "iv-code-review", topic: "interview", situation: "interview", prompt: "What do you look for when you review someone's pull request?" },
  { id: "iv-testing", topic: "interview", situation: "interview", prompt: "How do you test a mobile app before a release? What do you automate?" },
  { id: "iv-deadline", topic: "interview", situation: "interview", prompt: "Tell me about a time you couldn't make a deadline. What did you do?" },
  { id: "iv-new-tech", topic: "interview", situation: "interview", prompt: "How do you learn a new technology or a new codebase quickly?" },
  { id: "iv-performance", topic: "interview", situation: "interview", prompt: "A screen in the app is slow. Walk me through how you would find and fix the problem." },
  { id: "iv-onboard", topic: "interview", situation: "interview", prompt: "How would you help a new developer get productive in your team?" },
  { id: "iv-ai-tools", topic: "interview", situation: "interview", prompt: "How do you use AI coding tools in your daily work, and where do you not trust them?" },
  { id: "iv-strength", topic: "interview", situation: "interview", prompt: "What would your colleagues say is your biggest strength, and what should you improve?" },
  { id: "iv-remote", topic: "interview", situation: "interview", prompt: "What makes remote work in an international team go well, in your experience?" },
  { id: "iv-architecture", topic: "interview", situation: "interview", prompt: "Describe the architecture of an app you work on. How is the code organised?" },
  { id: "iv-priorities", topic: "interview", situation: "interview", prompt: "You get three urgent requests at the same time. How do you decide what comes first?" },
  { id: "iv-security", topic: "interview", situation: "interview", prompt: "What is different about building a banking app compared to other apps?" },
  { id: "iv-questions", topic: "interview", situation: "interview", prompt: "We're almost at the end. What would you like to know about the team and the role?" },

  // --- team: meetings and everyday work ---------------------------------------------------------
  { id: "tm-standup", topic: "team", situation: "standup", prompt: "Give your standup update: what you did yesterday, what you're doing today, and any blockers." },
  { id: "tm-standup-blocked", topic: "team", situation: "standup", prompt: "You're blocked by the backend team. Explain the situation in the standup and what you need." },
  { id: "tm-incident", topic: "team", situation: "incident", prompt: "There was a production bug last night. Explain what happened, the impact and what you've done so far.", context: "Users couldn't open their portfolio for an hour." },
  { id: "tm-postmortem", topic: "team", situation: "incident", prompt: "In the post-mortem, explain the root cause of the incident and how we can prevent it next time." },
  { id: "tm-tech-decision", topic: "team", situation: "tech_decision", prompt: "Propose moving our data fetching to RTK Query. Explain why, and what it would cost us." },
  { id: "tm-tech-tradeoff", topic: "team", situation: "tech_decision", prompt: "The team is choosing between building a component ourselves and using a library. Give your opinion." },
  { id: "tm-estimate", topic: "team", situation: "estimate", prompt: "The product owner asks how long the new payments screen will take. Give an estimate and explain the risks." },
  { id: "tm-planning", topic: "team", situation: "planning", prompt: "In sprint planning, explain which tasks your team takes this sprint and why." },
  { id: "tm-disagree", topic: "team", situation: "disagree", prompt: "The designer wants a complex animation two days before the release. Explain politely why you'd postpone it." },
  { id: "tm-scope", topic: "team", situation: "disagree", prompt: "A stakeholder wants to add a new feature to this sprint. Push back and suggest an alternative." },
  { id: "tm-demo", topic: "team", situation: "demo", prompt: "Present the feature your team finished this sprint at the sprint demo." },
  { id: "tm-recap", topic: "team", situation: "recap", prompt: "Sum up the meeting you just had: what was decided, who does what, and by when." },
  { id: "tm-retro", topic: "team", situation: "retro", prompt: "In the retrospective, say what went well this sprint and what we should change." },
  { id: "tm-code-review", topic: "team", situation: "code_review", prompt: "Explain to a colleague why you asked for changes in their pull request, and what they should do." },
  { id: "tm-onboarding", topic: "team", situation: "onboarding", prompt: "A new developer joins the team. Explain how the project is organised and where to start." },
  { id: "tm-one-on-one", topic: "team", situation: "one_on_one", prompt: "In a 1:1 with your manager, talk about how the last month went and what you'd like to work on." },
  { id: "tm-feedback", topic: "team", situation: "feedback", prompt: "Give feedback to a junior developer whose pull requests are often too big." },
  { id: "tm-design-po", topic: "team", situation: "design_po", prompt: "The requirements for the new screen are unclear. Explain to the product owner what you need to know." },
  { id: "tm-call-late", topic: "team", situation: "call", prompt: "You join a call late and the others are waiting for your part. Apologise and explain where things stand." },
  { id: "tm-small-talk", topic: "team", situation: "small_talk", prompt: "Before the meeting starts, a colleague asks what you did at the weekend. Tell them." },
];

export function monologuePrompt(id: string) {
  return MONOLOGUE_PROMPTS.find((p) => p.id === id) ?? null;
}
