/**
 * Czech names of the situations stored in items.situation (the keys come from SITUATIONS in
 * scripts/content-profile.ts). A test fails when the generator gets a situation with no name here.
 */
export const SITUATION_CS: Record<string, string> = {
  standup: "standup",
  planning: "plánování sprintu",
  code_review: "code review",
  incident: "incident",
  tech_decision: "technické rozhodnutí",
  estimate: "odhad",
  disagree: "zdvořilý nesouhlas",
  one_on_one: "1:1",
  design_po: "designér / product owner",
  interview: "pohovor",
  small_talk: "small talk",
  call: "videohovor",
  recap: "shrnutí schůzky",
  retro: "retrospektiva",
  demo: "demo sprintu",
  onboarding: "zaučování nováčka",
  feedback: "zpětná vazba v týmu",
};

/** The Czech name of a situation; an unknown key is shown as a readable phrase, never raw. */
export function situationName(key: string) {
  return SITUATION_CS[key] ?? key.replace(/_/g, " ");
}
