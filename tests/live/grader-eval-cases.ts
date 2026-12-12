// Labelled answers for the grader eval. `pass` is the verdict a fair colleague would give:
// meaning kept (wording free, small grammar slips fine) → pass; meaning changed → fail.
export type EvalCase = { id: string; item: number; input: "voice" | "text"; answer: string; pass: boolean; why: string };

export const EVAL_CASES: EvalCase[] = [
  // Different words, same meaning → must pass
  { id: "t0-unless", item: 0, input: "text", answer: "If backend doesn't give us the API by Wednesday, we won't finish it by Friday.", pass: true, why: "reordered, missing article" },
  { id: "t0-spoken", item: 0, input: "voice", answer: "um we won't make it by friday if the backend team doesn't deliver the api until wednesday", pass: true, why: "spoken, filler, 'until' slip" },
  { id: "t1-casual", item: 1, input: "voice", answer: "can you check the PR when you have time", pass: true, why: "plainer wording" },
  { id: "t2-paraphrase", item: 2, input: "text", answer: "On staging everything was OK, the bug appeared only after we deployed.", pass: true, why: "clauses swapped" },
  { id: "t3-paraphrase", item: 3, input: "voice", answer: "it doesn't have to be today it's enough by the end of the sprint", pass: true, why: "paraphrase" },
  { id: "t4-prefer", item: 4, input: "text", answer: "I would prefer to move it to the next release because it's quite risky.", pass: true, why: "prefer instead of rather" },
  { id: "t5-grammar", item: 5, input: "voice", answer: "I still work on it but I wait for the designer to send me the final version", pass: true, why: "tense errors, meaning intact" },
  { id: "t6-reason", item: 6, input: "text", answer: "We should use RTK Query since the other modules already use it.", pass: true, why: "shorter, same proposal" },
  { id: "t7-estimate", item: 7, input: "voice", answer: "my estimate is three days but it can be more if we have some problem with the navigation", pass: true, why: "paraphrase" },
  { id: "t8-clarify", item: 8, input: "text", answer: "So just to be sure, the buttons need to be visible in dark mode too?", pass: true, why: "paraphrase" },
  { id: "q11-status", item: 11, input: "voice", answer: "right now I'm doing the filter for transactions the UI is finished and I'm wiring it to the API nothing is blocking me", pass: true, why: "answers both parts" },
  { id: "q15-pushback", item: 15, input: "text", answer: "I don't think so. We are missing designs for error states and the API keeps changing. We could ship a smaller version first.", pass: true, why: "same stance, own words" },
  { id: "q17-smalltalk", item: 17, input: "voice", answer: "yeah I was at my parents and we cooked a big dinner it was nice", pass: true, why: "different content is fine for an open question" },
  // Quick answer: a short direct reply is a complete answer (he sees only the question, not the points)
  { id: "q13-short", item: 13, input: "voice", answer: "i think about three days", pass: true, why: "an estimate answers 'how long'" },
  { id: "q15-short", item: 15, input: "voice", answer: "no i don't think it's realistic", pass: true, why: "a clear opinion answers 'do you think'" },
  { id: "q19-short", item: 19, input: "text", answer: "I don't think we need it.", pass: true, why: "an opinion without reasons is still an answer" },
  { id: "q17-short", item: 17, input: "voice", answer: "yes i went hiking", pass: true, why: "short small-talk reply" },
  { id: "q11-short", item: 11, input: "voice", answer: "i'm working on the login screen and nothing is blocking me", pass: true, why: "both asked parts, briefly" },
  { id: "q14-no-explanation", item: 14, input: "text", answer: "Yes, I can.", pass: false, why: "asked to explain, explains nothing" },
  // Quick answer about a scene he cannot see: an invented detail is right, a general reply still counts
  { id: "q100-vague", item: 100, input: "voice", answer: "i think this part is the hardest", pass: true, why: "nothing concrete to name; invited to invent, not failed" },
  { id: "q100-other-detail", item: 100, input: "voice", answer: "the testing i think", pass: true, why: "a different invented detail than the examples" },
  { id: "q100-offtopic", item: 100, input: "text", answer: "I like estimating tasks with my team.", pass: false, why: "does not say which part" },
  { id: "q14-invented", item: 14, input: "voice", answer: "yes i'd like you to split the big component into two smaller ones", pass: true, why: "invented but plausible change" },
  // Correct but stiff, word for word from Czech: still passes; "Řekni to takhle" must sound natural
  { id: "t8-stiff", item: 8, input: "voice", answer: "i just make sure that i understand it correctly the buttons must be visible also in the dark mode", pass: true, why: "Czech word order, natural target expected" },
  { id: "t5-czech-order", item: 5, input: "voice", answer: "on it i still work but i wait until designer sends me final version", pass: true, why: "Czech word order and tenses" },
  { id: "t6-czech-order", item: 6, input: "text", answer: "I think that it would be better to use RTK Query, because we have it already in the other modules.", pass: true, why: "correct, slightly Czech word order" },
  // A whole part of the message is missing: meaning only (short note), no long "error" for it
  { id: "t0-missing-part", item: 0, input: "voice", answer: "we won't make it to friday", pass: false, why: "the condition is missing" },
  { id: "q18-incident", item: 18, input: "text", answer: "I'd find out if it's caused by the new release and if yes, roll it back first. Then we investigate.", pass: true, why: "key steps present" },

  // Similar words, different meaning → must fail
  { id: "t0-flip", item: 0, input: "text", answer: "We will make it by Friday because the backend delivered the API on Wednesday.", pass: false, why: "condition turned into fact, opposite outcome" },
  { id: "t1-flip", item: 1, input: "text", answer: "Could you take a look at the PR right now?", pass: false, why: "drops 'when you have a moment', becomes urgent" },
  { id: "t2-flip", item: 2, input: "voice", answer: "the bug showed up on staging but after the deployment everything worked", pass: false, why: "places swapped" },
  { id: "t3-flip", item: 3, input: "text", answer: "You have to do it today, not at the end of the sprint.", pass: false, why: "negation lost" },
  { id: "t4-flip", item: 4, input: "voice", answer: "I'd rather put it in this release it's not risky", pass: false, why: "opposite decision" },
  { id: "t5-flip", item: 5, input: "text", answer: "I've finished it and sent the final version to the designer.", pass: false, why: "different state and direction" },
  { id: "t7-flip", item: 7, input: "text", answer: "I estimate three weeks, but it could be less if the navigation works.", pass: false, why: "days → weeks, more → less" },
  { id: "t9-flip", item: 9, input: "voice", answer: "how long will you be working here", pass: false, why: "past duration → future" },
  { id: "t6-flip", item: 6, input: "text", answer: "I think we shouldn't use RTK Query because we don't have it anywhere else.", pass: false, why: "opposite recommendation" },
  { id: "q13-offtopic", item: 13, input: "voice", answer: "the settings screen is nice I like the design", pass: false, why: "doesn't answer how long" },
  { id: "q16-wrong", item: 16, input: "text", answer: "I usually work from home on Mondays.", pass: false, why: "unrelated to the question" },
  { id: "t8-statement", item: 8, input: "text", answer: "The buttons are not visible in dark mode.", pass: false, why: "check question becomes a wrong claim" },
];
