// Real Claude for "Rozhovor": two follow-up questions and the evaluation at the end.
// Skips without ANTHROPIC_API_KEY. Run: pnpm test:live tests/live/conversation.test.ts  (3 Sonnet calls)
import { describe, expect, it } from "vitest";
import { MIN_TURNS } from "@/lib/conversation";
import { scenarioById } from "@/lib/conversation-scenarios";
import { type Exchange, getConversationAi } from "@/lib/grading/conversation-ai";

const hasKey = !!process.env.ANTHROPIC_API_KEY;
const words = (s: string) => s.trim().split(/\s+/).length;

describe.skipIf(!hasKey)("conversation AI (real Claude)", () => {
  it("asks one short follow-up about what he said, keeps going before the minimum, and evaluates fairly", { timeout: 240_000 }, async () => {
    const ai = getConversationAi();
    const scenario = scenarioById("iv-rn-senior")!;
    // B1 answers as the speech recognition writes them: fillers, czechisms, no punctuation at times.
    const exchanges: Exchange[] = [
      {
        question: scenario.opening,
        answer:
          "Yes so um I am working like a team lead in mobile banking app, we are four developers and we are doing it in React Native. Before that I was working two years in an agency where I did um websites and some apps.",
      },
    ];

    const r1 = await ai.reply({ scenario, exchanges });
    console.log("Q2:", r1.result.message);
    expect(r1.result.done).toBe(false);
    expect(r1.result.message.trim().endsWith("?")).toBe(true);
    expect(words(r1.result.message)).toBeLessThanOrEqual(45);
    expect((r1.result.message.match(/\?/g) ?? []).length).toBe(1);
    // A follow-up, not a lesson: no comments on his English.
    expect(r1.result.message).not.toMatch(/\b(grammar|correct(ion)?|you should say|mistake)\b/i);

    // An answer that does not answer the question: the evaluation should notice.
    exchanges.push({ question: r1.result.message, answer: "Yes it was good I think. I like React Native." });
    const r2 = await ai.reply({ scenario, exchanges });
    console.log("Q3:", r2.result.message);
    expect(r2.result.done).toBe(false); // 2 answers < MIN_TURNS
    expect(MIN_TURNS).toBeGreaterThan(2);
    expect(r2.result.message.trim().endsWith("?")).toBe(true);

    // The evaluation gets a fixed third question, so the answer surely fits it.
    exchanges.push({
      question: "Can you tell me about a project you're proud of and what your own part was?",
      answer:
        "OK so for example last year we had a problem with performance on the portfolio screen, it was very slow. I have found that the list was rendering everything, so we changed it to FlashList and the screen was two times faster.",
    });
    const ev = await ai.evaluate({ scenario, exchanges });
    console.log(JSON.stringify(ev.result, null, 2));
    const e = ev.result;
    expect(e.answers).toHaveLength(3);
    expect(e.goals_covered).toHaveLength(scenario.goals.length);
    expect(e.goals_covered[0]).toBe(true); // his current role
    expect(e.answers[1].answered).not.toBe("yes"); // the vague one
    expect(e.answers[2].answered).toBe("yes");
    expect(e.summary_cs).toMatch(/[áčďéěíňóřšťúůýž]/i);
    expect(e.summary_cs.length).toBeLessThanOrEqual(260);
    expect(e.fixes.length).toBeLessThanOrEqual(3);
    for (const f of e.fixes) {
      expect(f.better).not.toMatch(/[čďěňřšťůž]/i);
      expect(f.explanation_cs).toMatch(/[áčďéěíňóřšťúůýž]/i);
    }
    expect(e.phrases.length).toBeGreaterThanOrEqual(2);
    expect(e.phrases.length).toBeLessThanOrEqual(3);
  });
});
