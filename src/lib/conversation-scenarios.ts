import type { Scenario } from "./conversation";

/**
 * Conversations for "Rozhovor": each with a clear goal (goal-oriented talks gave the largest
 * effect in the studies). Generic wording: no company, client or colleague names. Ids are stored
 * with each conversation: never reuse or rename one, add new ones instead.
 */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: "iv-rn-senior",
    topic: "interview",
    situation: "interview",
    title_cs: "Pohovor · Senior React Native developer",
    context_cs: "Úvodní kolo pohovoru do mezinárodní fintech firmy. Ptá se engineering manažer.",
    role: "an engineering manager at an international fintech company, interviewing a candidate for a Senior React Native Developer role in a remote team",
    goals: [
      "his current role and experience",
      "a project he is proud of and his own part in it",
      "how he handles a disagreement in the team",
      "why he is looking for a new job and what he wants next",
    ],
    goals_cs: ["současná role a zkušenosti", "projekt, na který jsi hrdý, a tvoje část", "jak řešíš neshodu v týmu", "proč měníš práci a co chceš dál"],
    opening: "Hi, thanks for joining. Could you start by telling me a bit about yourself and what you're working on right now?",
  },
  {
    id: "iv-technical",
    topic: "interview",
    situation: "interview",
    title_cs: "Pohovor · technické kolo",
    context_cs: "Technické kolo pohovoru. Ptá se senior mobilní vývojář z týmu, do kterého by ses hlásil.",
    role: "a senior mobile engineer running the technical round of an interview for a React Native position; friendly but curious about the details",
    goals: [
      "how his current app is structured (architecture, state, data fetching)",
      "how he tests the app before a release",
      "how he would find and fix a performance problem",
      "a technical decision he would make differently today, and why",
    ],
    goals_cs: ["jak je postavená tvoje aplikace", "jak testuješ před vydáním", "jak najdeš a opravíš problém s výkonem", "technické rozhodnutí, které bys dnes udělal jinak"],
    opening: "Let's talk a bit about the technical side. How is the app you're working on built?",
  },
  {
    id: "iv-behavioral",
    topic: "interview",
    situation: "interview",
    title_cs: "Pohovor · situační otázky",
    context_cs: "Pohovor na pozici team leada. Hiring manažerka se ptá na konkrétní situace z praxe.",
    role: "a hiring manager interviewing a candidate for a mobile team lead position, asking behavioural questions and looking for concrete examples (situation, what he did, the result)",
    goals: [
      "a concrete situation when something went wrong in a project he led, and what he did",
      "the result and what he learned",
      "how he works with a difficult stakeholder",
      "how he gives feedback to a junior developer",
    ],
    goals_cs: ["konkrétní situace, kdy se projekt pokazil", "výsledek a co sis z toho vzal", "spolupráce s náročným stakeholderem", "jak dáváš zpětnou vazbu juniorovi"],
    opening: "Tell me about a time something went wrong in a project you were leading. What happened?",
  },
  {
    id: "tm-standup-po",
    topic: "team",
    situation: "standup",
    title_cs: "Standup · product owner se doptává",
    context_cs: "Ranní standup. Pracuješ na nové obrazovce plateb a product owner se doptává na stav.",
    role: "the product owner in the team's daily standup; the learner is a developer working on the new payments screen; you ask short, practical follow-up questions",
    goals: ["what is done on the payments screen", "what is left and when it will be ready", "any blockers or dependencies", "whether the sprint goal is at risk"],
    goals_cs: ["co je hotové", "co zbývá a kdy to bude", "blokery a závislosti", "jestli je cíl sprintu v ohrožení"],
    opening: "Morning! What's the status of the payments screen?",
  },
  {
    id: "tm-estimate",
    topic: "team",
    situation: "estimate",
    title_cs: "Odhad · tlak na termín",
    context_cs: "Product owner chce nový graf portfolia do vydání za dva týdny. Jsi team lead a máš říct, jestli to stihnete.",
    role: "a product owner who needs a new portfolio chart for a release in two weeks and pushes politely for a commitment; the learner is the mobile team lead",
    goals: ["his estimate and how sure he is", "what is risky or unknown", "what could be cut or done later to make the date", "what he can commit to"],
    goals_cs: ["odhad a jak moc si jsi jistý", "rizika a neznámé", "co vynechat nebo odložit", "k čemu se zavážeš"],
    opening: "We need the new portfolio chart for the release in two weeks. Can your team make it?",
  },
  {
    id: "tm-incident",
    topic: "team",
    situation: "incident",
    title_cs: "Incident · manažer chce vědět, co se stalo",
    context_cs: "V noci padala obrazovka portfolia na produkci. Tvůj manažer se ptá, co se stalo.",
    role: "the learner's engineering manager, asking about a production incident last night (the portfolio screen did not load for some users); calm, wants the facts",
    goals: ["the impact on users", "the root cause", "what was fixed and the current status", "how to prevent it next time"],
    goals_cs: ["dopad na uživatele", "příčina", "co je opravené a jaký je stav", "jak tomu příště předejít"],
    opening: "I heard there was a problem in production last night. What happened?",
  },
  {
    id: "tm-tech-decision",
    topic: "team",
    situation: "tech_decision",
    title_cs: "Technická diskuze · obhaj svůj návrh",
    context_cs: "Navrhl jsi přejít na RTK Query. Skeptický senior kolega se ptá proč a co to bude stát.",
    role: "a sceptical senior colleague (architect) discussing the learner's proposal to move the app's data fetching to RTK Query; you raise a real objection at some point",
    goals: ["the benefits he expects", "the cost and how he would migrate", "the risks", "his answer to your objection"],
    goals_cs: ["přínosy", "cena a postup migrace", "rizika", "odpověď na námitku"],
    opening: "I saw your proposal to switch our data fetching to RTK Query. Why do you think we need it?",
  },
  {
    id: "tm-one-on-one",
    topic: "team",
    situation: "one_on_one",
    title_cs: "1:1 s manažerem",
    context_cs: "Pravidelné 1:1 s tvým manažerem.",
    role: "the learner's manager in a regular one-on-one; supportive, asks open questions",
    goals: ["how things are going for him", "a current challenge", "what he wants to learn or grow into", "feedback he has for the manager or the team"],
    goals_cs: ["jak se ti daří", "aktuální výzva", "co se chceš naučit", "zpětná vazba pro manažera nebo tým"],
    opening: "So, how are things going for you lately?",
  },
];

export function scenarioById(id: string) {
  return SCENARIOS.find((s) => s.id === id) ?? null;
}
