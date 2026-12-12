import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useState } from "react";
import { AnnotatedText, isShortFix, sortErrors } from "@/components/trainer/annotate";
import { Details, DetailsToggle, MeaningNote, PromptLine, SaidLine, Tip, Verdict } from "@/components/trainer/feedback";
import { needsRepeat, targetSentence } from "@/lib/grading/target";
import { Summary, type SessionSummary } from "@/components/trainer/summary";
import type { Grade, GradeError } from "@/lib/types";
import { grade, item, result } from "./utils";

const err = (span: string, severity: GradeError["severity"], correction = `${span}!`): GradeError => ({
  span,
  category: "article",
  severity,
  correction,
  explanation_cs: `vysvětlení ${span}`,
});

/** Details with its toggle, as the feedback screen wires them. */
function DetailsWithToggle(props: Omit<Parameters<typeof Details>[0], "open">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <DetailsToggle open={open} onToggle={() => setOpen(!open)} />
      <Details open={open} {...props} />
    </>
  );
}

const four = [err("cosmetic one", "cosmetic"), err("noticeable one", "noticeable"), err("blocker", "blocks_understanding"), err("noticeable two", "noticeable")];

describe("SaidLine / Details", () => {
  it("highlights at most two errors in the sentence, worst first", () => {
    const text = "blocker and noticeable one and noticeable two and cosmetic one";
    render(<SaidLine grade={grade({ errors: four })} text={text} />);
    const sentence = screen.getByText("Řekl jsi").nextElementSibling as HTMLElement;
    const struck = sentence.querySelectorAll(".line-through");
    expect([...struck].map((s) => s.textContent)).toEqual(["blocker", "noticeable one"]);
    expect(within(sentence).getByText("blocker!")).toBeInTheDocument();
  });

  it("says 'Napsal jsi' for a typed answer and shows plain text without a grade", () => {
    render(<SaidLine grade={null} text="we was late" typed />);
    expect(screen.getByText("Napsal jsi").nextElementSibling).toHaveTextContent("we was late");
  });

  it("keeps the tip, explanations, the idiomatic version, the example and speed collapsed", () => {
    const g = grade({ errors: four, natural_idiomatic: "Friday's not realistic.", avoided_hard_part: true, avoided_note_cs: "Vyhnul ses podmínce." });
    render(<DetailsWithToggle grade={g} item={item()} target="We won't make it by Friday." metrics={result().metrics} inputMode="text" />);
    expect(screen.queryByText("vysvětlení blocker")).not.toBeInTheDocument();
    expect(screen.queryByText("Zapamatuj si")).not.toBeInTheDocument();
    expect(screen.queryByText("Friday's not realistic.")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Podrobnosti" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    for (const e of four) expect(screen.getByText(`vysvětlení ${e.span}`)).toBeInTheDocument();
    expect(screen.getByText("Friday's not realistic.")).toBeInTheDocument();
    expect(screen.getByText("Vyhnul ses podmínce.")).toBeInTheDocument();
    expect(screen.getByText("We won't make it by Friday.")).toBeInTheDocument(); // colleague's example
    expect(screen.getByText(/první úhoz 1,5 s/)).toBeInTheDocument();
    expect(screen.getByText("Zapamatuj si")).toBeInTheDocument();
  });

  it("leaves out an idiomatic version that only repeats the target", () => {
    render(<DetailsWithToggle grade={grade({ natural_idiomatic: "we won't make it by friday" })} item={item()} target="We won't make it by Friday." metrics={result().metrics} inputMode="voice" />);
    fireEvent.click(screen.getByRole("button", { name: "Podrobnosti" }));
    expect(screen.queryByText("Idiomatičtěji")).not.toBeInTheDocument();
  });

  it("shows the meaning note only when the meaning is off, and one tip", () => {
    const { rerender } = render(<MeaningNote grade={grade({ meaning: "full", meaning_note_cs: "Sedí." })} />);
    expect(screen.queryByText("Sedí.")).not.toBeInTheDocument();
    rerender(<MeaningNote grade={grade({ meaning: "partial", meaning_note_cs: "Chybí podmínka." })} />);
    expect(screen.getByText("Chybí podmínka.")).toBeInTheDocument();
    render(<Tip grade={grade()} />);
    expect(screen.getByText("make it by Friday")).toBeInTheDocument();
    expect(screen.getByText("stihnout do")).toBeInTheDocument();
  });
});

describe("PromptLine", () => {
  it("shows what he answered to: the Czech sentence or the English question", () => {
    const { rerender } = render(<PromptLine item={item({ prompt: "Nestihneme to do pátku." })} />);
    expect(screen.getByText("Nestihneme to do pátku.")).toBeInTheDocument();
    expect(screen.getByText(/Věta k překladu/)).toHaveClass("sr-only");
    rerender(<PromptLine item={item({ mode: "quick_answer", prompt: "What are you working on?" })} />);
    expect(screen.getByText("What are you working on?")).toBeInTheDocument();
  });
});

describe("AnnotatedText", () => {
  const wrap = (ui: React.ReactNode) => render(<p data-testid="p">{ui}</p>).getByTestId("p");

  it("puts a short fix above the struck words as ruby text", () => {
    const p = wrap(<AnnotatedText text="in few hours" errors={[err("few", "noticeable", "a few")]} />);
    const ruby = p.querySelector("ruby")!;
    expect(ruby.querySelector(".line-through")?.textContent).toBe("few");
    expect(ruby.querySelector("rt")?.textContent).toBe("a few");
  });

  it("only strikes out a long fix (the target sentence shows it), so lines never break apart", () => {
    const long = err("Most users' fix", "blocks_understanding", "Most users aren't affected, and the fix");
    expect(isShortFix(long)).toBe(false);
    expect(isShortFix(err("few", "noticeable", "a few"))).toBe(true);
    expect(isShortFix(err("one two three four five", "noticeable", "x"))).toBe(false); // long span
    const p = wrap(<AnnotatedText text="Most users' fix in few hours" errors={[long, err("few", "noticeable", "a few")]} />);
    expect([...p.querySelectorAll(".line-through")].map((x) => x.textContent)).toEqual(["Most users' fix", "few"]);
    expect(p.textContent).not.toContain("aren't affected");
    expect([...p.querySelectorAll("rt")].map((x) => x.textContent)).toEqual(["a few"]);
  });

  it("marks spans case-insensitively and keeps the rest of the text", () => {
    const p = wrap(<AnnotatedText text="We Was late again" errors={[err("we was", "noticeable", "we were")]} />);
    // The correction follows the struck words in the DOM (ruby text above them).
    expect(p.textContent).toBe("We Waswe were late again");
    expect(p.querySelector(".line-through")?.textContent).toBe("We Was");
  });

  it("skips spans that are missing or overlap an earlier one", () => {
    const p = wrap(<AnnotatedText text="the the code" errors={[err("the the", "noticeable"), err("the code", "noticeable"), err("absent", "noticeable")]} />);
    expect([...p.querySelectorAll(".line-through")].map((x) => x.textContent)).toEqual(["the the"]);
  });

  it("marks a repeated word at its second occurrence when the first is taken", () => {
    const p = wrap(<AnnotatedText text="fix it fix it" errors={[err("fix it", "noticeable", "A"), err("fix it", "cosmetic", "B")]} />);
    expect(p.querySelectorAll(".line-through")).toHaveLength(2);
  });

  it("shows a placeholder for an empty answer", () => {
    expect(wrap(<AnnotatedText text="  " errors={[]} />).textContent).toBe("(nic)");
  });

  it("sortErrors orders by severity", () => {
    expect(sortErrors(four).map((e) => e.severity)).toEqual(["blocks_understanding", "noticeable", "noticeable", "cosmetic"]);
  });
});

describe("Verdict and the target sentence", () => {
  it("shows passed, failed and slow on one line", () => {
    const { rerender } = render(<Verdict passed onTime />);
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(screen.queryByText(/pomalu/)).not.toBeInTheDocument();
    rerender(<Verdict passed onTime={false} />);
    expect(screen.getByText("· pomalu")).toBeInTheDocument();
    rerender(<Verdict passed={false} onTime={false} />);
    expect(screen.getByText("Nesplněno")).toBeInTheDocument();
    expect(screen.queryByText(/pomalu/)).not.toBeInTheDocument();
  });

  it("uses the grader's target sentence, and a fallback for older grades", () => {
    expect(targetSentence(grade({ target_sentence: "The portfolio screen is missing an empty state." }))).toBe(
      "The portfolio screen is missing an empty state.",
    );
    // grader-v1/v2 grades have no target_sentence.
    const legacy = (over: Partial<Grade>) => grade({ target_sentence: undefined as unknown as string, ...over });
    expect(targetSentence(legacy({ minimal_correction: "Short one.", natural_simple: "Simple." }))).toBe("Short one.");
    expect(targetSentence(legacy({ minimal_correction: "word ".repeat(31), natural_simple: "Simple." }))).toBe("Simple.");
    expect(targetSentence(legacy({ minimal_correction: "", natural_simple: "Simple." }))).toBe("Simple.");
  });

  it("asks for a repeat unless the answer passed, correct and natural", () => {
    expect(needsRepeat(grade(), true)).toBe(false);
    expect(needsRepeat(grade({ errors: [err("x", "cosmetic")] }), true)).toBe(false);
    expect(needsRepeat(grade({ errors: [err("x", "noticeable")] }), true)).toBe(true);
    expect(needsRepeat(grade({ naturalness: "understandable_but_unnatural" }), true)).toBe(true);
    expect(needsRepeat(grade(), false)).toBe(true);
  });
});

describe("Summary", () => {
  const s: SessionSummary = {
    attempts: 5,
    excluded: 1,
    passed: 4,
    passedOnTime: 3,
    newItems: 4,
    newPassedOnTime: 2,
    medianLatencyMs: 1800,
    medianWpm: 112.4,
    medianMsPerRefWord: 950,
    latencyN: 4,
    wpmN: 4,
    msPerRefWordN: 4,
    toReview: [
      { prompt: "Pomalá věta", passed: true, onTime: false },
      { prompt: "Špatná věta", passed: false, onTime: false },
    ],
    mode: "translation",
    inputMode: "voice",
  };

  it("shows the score, sample sizes and what comes back", () => {
    const again = () => {};
    render(<Summary summary={s} onAgain={again} onClose={again} />);
    // Headline: new items only (like the main stat); all attempts are in the line below.
    expect(screen.getByRole("heading", { name: "2 z 4 správně a včas" })).toBeInTheDocument();
    expect(
      screen.getByText("Nové věty · splněno 4 z 5 · všechny pokusy: 3 z 5 správně a včas · vyřazeno 1"),
    ).toBeInTheDocument();
    expect(screen.getByText("0,9 s")).toBeInTheDocument(); // time per word
    expect(screen.getByText("112 sl./min")).toBeInTheDocument();
    expect(screen.getAllByText("n = 4")).toHaveLength(2);
    expect(screen.getByText("Vrátí se příště (2)")).toBeInTheDocument();
    expect(screen.getByText("pomalu")).toBeInTheDocument();
  });

  it("a session of reviews only says so in the headline", () => {
    render(<Summary summary={{ ...s, newItems: 0, newPassedOnTime: 0, excluded: 0 }} onAgain={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "3 z 5 správně a včas" })).toBeInTheDocument();
    expect(screen.getByText("Jen opakování · splněno 4 z 5")).toBeInTheDocument();
  });

  it("text sessions show no tempo; buttons call back", () => {
    let clicked = "";
    render(<Summary summary={{ ...s, inputMode: "text", mode: "quick_answer", toReview: [] }} onAgain={() => (clicked = "again")} onClose={() => (clicked = "close")} />);
    expect(screen.queryByText(/Tempo/)).not.toBeInTheDocument();
    expect(screen.getByText("První klávesa · medián")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ještě jednu" }));
    expect(clicked).toBe("again");
    fireEvent.click(screen.getByRole("button", { name: "Zpět na přehled" }));
    expect(clicked).toBe("close");
  });
});
