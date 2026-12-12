import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { AnnotatedText, isShortFix, sortErrors } from "@/components/trainer/annotate";
import {
  DetailsContent,
  DetailsSheet,
  DetailsToggle,
  MeaningNote,
  PromptLine,
  SaidLine,
  TargetBlock,
  Tip,
  Verdict,
} from "@/components/trainer/feedback";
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
function DetailsWithToggle(props: Parameters<typeof DetailsContent>[0]) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <DetailsToggle open={open} onToggle={() => setOpen(!open)} />
      <DetailsSheet open={open} onClose={() => setOpen(false)} actions={<button type="button">Nesouhlasím</button>}>
        <DetailsContent {...props} />
      </DetailsSheet>
    </>
  );
}

/** The struck-out words (without the screen-reader prefix). */
const struck = (el: Element) => [...el.querySelectorAll("[data-struck]")].map((s) => s.lastChild?.textContent);
/** Text as seen on screen: screen-reader-only words left out. */
function visible(el: Element) {
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll(".sr-only").forEach((x) => x.remove());
  return c.textContent;
}

const four = [err("cosmetic one", "cosmetic"), err("noticeable one", "noticeable"), err("blocker", "blocks_understanding"), err("noticeable two", "noticeable")];

describe("SaidLine / Details", () => {
  it("highlights at most two errors in the sentence, worst first", () => {
    const text = "blocker and noticeable one and noticeable two and cosmetic one";
    render(<SaidLine grade={grade({ errors: four })} text={text} />);
    const sentence = screen.getByText("Řekl jsi").nextElementSibling as HTMLElement;
    expect(struck(sentence)).toEqual(["blocker", "noticeable one"]);
    expect(within(sentence).getByText("blocker!")).toBeInTheDocument();
    // The strikes are drawn one after the other: the second starts 300 ms later.
    const marks = [...sentence.querySelectorAll<HTMLElement>("[data-struck]")];
    expect(marks.map((m) => m.style.getPropertyValue("--strike-at"))).toEqual(["550ms", "850ms"]);
    expect(within(marks[0]).getByText(/přeškrtnuto/)).toHaveClass("sr-only");
  });

  it("says 'Napsal jsi' for a typed answer and shows plain text without a grade", () => {
    render(<SaidLine grade={null} text="we was late" typed />);
    expect(screen.getByText("Napsal jsi").nextElementSibling).toHaveTextContent("we was late");
  });

  it("keeps the tip, explanations, the idiomatic version, the example and speed in a dialog", () => {
    const g = grade({ errors: four, natural_idiomatic: "Friday's not realistic.", avoided_hard_part: true, avoided_note_cs: "Vyhnul ses podmínce." });
    render(<DetailsWithToggle grade={g} item={item()} onScreen={["We can't make it by Friday."]} metrics={result().metrics} inputMode="text" />);
    expect(screen.queryByText("vysvětlení blocker")).not.toBeInTheDocument();
    expect(screen.queryByText("Zapamatuj si")).not.toBeInTheDocument();
    expect(screen.queryByText("Friday's not realistic.")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Podrobnosti" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog", { name: "Podrobnosti" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("button", { name: "Nesouhlasím" })).toBeInTheDocument();
    for (const e of four) expect(screen.getByText(`vysvětlení ${e.span}`)).toBeInTheDocument();
    expect(screen.getByText("Friday's not realistic.")).toBeInTheDocument();
    expect(screen.getByText("Vyhnul ses podmínce.")).toBeInTheDocument();
    expect(screen.getByText("We won't make it by Friday.")).toBeInTheDocument(); // colleague's example
    expect(screen.getByText(/první úhoz 1,5 s/)).toBeInTheDocument();
    expect(screen.getByText("Zapamatuj si")).toBeInTheDocument();
  });

  it("never repeats a sentence that is already on the screen (either side of the switch)", () => {
    render(<DetailsWithToggle grade={grade({ natural_idiomatic: "Sure thing." })} item={item()} onScreen={["We can't make it.", "We won't make it by Friday."]} metrics={result().metrics} inputMode="text" />);
    fireEvent.click(screen.getByRole("button", { name: "Podrobnosti" }));
    expect(screen.queryByText(/Jak by to řekl kolega/)).not.toBeInTheDocument();
    expect(screen.getByText("Sure thing.")).toBeInTheDocument();
  });

  it("leaves out an idiomatic version that only repeats the target", () => {
    render(<DetailsWithToggle grade={grade({ natural_idiomatic: "we won't make it by friday" })} item={item()} onScreen={["We won't make it by Friday."]} metrics={result().metrics} inputMode="voice" />);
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
    expect(struck(ruby)).toEqual(["few"]);
    expect(visible(ruby.querySelector("rt")!)).toBe("a few");
    // The fix comes up after the strike is drawn.
    expect(ruby.querySelector<HTMLElement>(".strike-fix")!.style.getPropertyValue("--fix-at")).toBe("750ms");
  });

  it("only strikes out a long fix (the target sentence shows it), so lines never break apart", () => {
    const long = err("Most users' fix", "blocks_understanding", "Most users aren't affected, and the fix");
    expect(isShortFix(long)).toBe(false);
    expect(isShortFix(err("few", "noticeable", "a few"))).toBe(true);
    expect(isShortFix(err("one two three four five", "noticeable", "x"))).toBe(false); // long span
    const p = wrap(<AnnotatedText text="Most users' fix in few hours" errors={[long, err("few", "noticeable", "a few")]} />);
    expect(struck(p)).toEqual(["Most users' fix", "few"]);
    expect(p.textContent).not.toContain("aren't affected");
    expect([...p.querySelectorAll("rt")].map((x) => visible(x))).toEqual(["a few"]);
    // A short struck span never wraps (its fix sits above it); a long one may.
    const [longSpan, shortSpan] = p.querySelectorAll("[data-struck]");
    expect(shortSpan).toHaveClass("whitespace-nowrap");
    expect(longSpan).not.toHaveClass("whitespace-nowrap");
  });

  it("marks spans case-insensitively and keeps the rest of the text", () => {
    const p = wrap(<AnnotatedText text="We Was late again" errors={[err("we was", "noticeable", "we were")]} />);
    // The correction follows the struck words in the DOM (ruby text above them).
    expect(visible(p)).toBe("We Waswe were late again");
    expect(struck(p)).toEqual(["We Was"]);
  });

  it("skips spans that are missing or overlap an earlier one", () => {
    const p = wrap(<AnnotatedText text="the the code" errors={[err("the the", "noticeable"), err("the code", "noticeable"), err("absent", "noticeable")]} />);
    expect(struck(p)).toEqual(["the the"]);
  });

  it("marks a repeated word at its second occurrence when the first is taken", () => {
    const p = wrap(<AnnotatedText text="fix it fix it" errors={[err("fix it", "noticeable", "A"), err("fix it", "cosmetic", "B")]} />);
    expect(p.querySelectorAll("[data-struck]")).toHaveLength(2);
  });

  it("shows a placeholder for an empty answer", () => {
    expect(wrap(<AnnotatedText text="  " errors={[]} />).textContent).toBe("(nic)");
  });

  it("sortErrors orders by severity", () => {
    expect(sortErrors(four).map((e) => e.severity)).toEqual(["blocks_understanding", "noticeable", "noticeable", "cosmetic"]);
  });
});

describe("Verdict and the target sentence", () => {
  it("shows passed, failed and slow on one line, each with its own drawn shape", () => {
    const { container, rerender } = render(<Verdict passed onTime />);
    const mark = () => container.querySelector("[data-mark]");
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(screen.queryByText(/pomalu/)).not.toBeInTheDocument();
    expect(mark()).toHaveAttribute("data-mark", "ok");
    expect(mark()).toHaveAttribute("data-draw");
    rerender(<Verdict passed onTime={false} />);
    expect(screen.getByText("pomalu", { exact: false })).toHaveClass("text-slow");
    expect(mark()).toHaveAttribute("data-mark", "slow");
    rerender(<Verdict passed={false} onTime={false} />);
    expect(screen.getByText("Nesplněno")).toBeInTheDocument();
    expect(screen.queryByText(/pomalu/)).not.toBeInTheDocument();
    expect(mark()).toHaveAttribute("data-mark", "fail");
    // Black and white: tick, clock hands and cross are different paths, not just colours.
    const paths = new Set<string>();
    for (const [p, t] of [[true, true], [true, false], [false, true]] as const) {
      rerender(<Verdict passed={p} onTime={t} />);
      paths.add(mark()!.querySelector("path")!.getAttribute("d")!);
    }
    expect(paths.size).toBe(3);
  });

  it("an excluded attempt says Vyřazeno, without a mark", () => {
    const { container } = render(<Verdict passed onTime excluded />);
    expect(screen.getByText("Vyřazeno")).toHaveClass("text-muted");
    expect(container.querySelector("[data-mark]")).toBeNull();
  });

  it("the target's underline grows while it plays and turns green after a matched repeat", () => {
    const onPlay = vi.fn();
    const { rerender } = render(<TargetBlock target="We won't make it." underline="idle" speakMs={1800} playing={false} onPlay={onPlay} />);
    const sentence = () => screen.getByTestId("target-sentence");
    expect(sentence()).toHaveAttribute("data-state", "idle");
    fireEvent.click(screen.getByRole("button", { name: "Přehrát větu" }));
    expect(onPlay).toHaveBeenCalled();
    rerender(<TargetBlock target="We won't make it." underline="playing" speakMs={1800} playing onPlay={onPlay} />);
    expect(sentence()).toHaveAttribute("data-state", "playing");
    expect(sentence().style.getPropertyValue("--speak-ms")).toBe("1800ms");
    expect(screen.getByRole("button", { name: "Zastavit přehrávání" })).toBeInTheDocument();
    rerender(<TargetBlock target="We won't make it." underline="ok" speakMs={1800} playing={false} onPlay={null} />);
    expect(sentence()).toHaveAttribute("data-state", "ok");
    expect(screen.queryByRole("button", { name: "Přehrát větu" })).not.toBeInTheDocument();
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

  it("shows the score, a mark per sentence, the changes and what comes back", () => {
    const again = () => {};
    const { container } = render(
      <Summary
        summary={{ ...s, minutes: 10, marks: ["ok", "slow", "fail", "excluded", "ok"], previous: { medianLatencyMs: 2000, medianWpm: 100, medianMsPerRefWord: 1100 } }}
        onAgain={again}
        onClose={again}
      />,
    );
    // Headline: new items only (like the main stat).
    expect(screen.getByRole("heading", { name: "2 z 4 správně a včas" })).toBeInTheDocument();
    expect(screen.getByText("Hotovo · 10 minut · 5 vět")).toBeInTheDocument();
    const marks = screen.getByRole("img", { name: /^Věty po řadě/ });
    expect(marks).toHaveAccessibleName("Věty po řadě: 2 splněno včas, 1 pomalu, 1 nesplněno, 1 vyřazeno");
    expect([...marks.querySelectorAll("[data-mark]")].map((m) => m.getAttribute("data-mark"))).toEqual(["ok", "slow", "fail", "excluded", "ok"]);
    // Drawn one after the other: the first at 500 ms, then every 60 ms.
    expect([...marks.querySelectorAll<SVGElement>("[data-mark]")].map((m) => m.style.getPropertyValue("--vm-delay"))).toEqual(["500ms", "560ms", "620ms", "680ms", "740ms"]);
    // Time per word 0,95 s against 1,10 s: faster, so a green arrow down; tempo 112 against 100: up.
    expect(screen.getByText("0,95 s")).toBeInTheDocument();
    expect(screen.getByText("112")).toBeInTheDocument();
    const deltas = [...container.querySelectorAll("[data-delta]")];
    expect(deltas.map((d) => [d.getAttribute("data-delta"), d.textContent])).toEqual([
      ["better", "0,15 s"],
      ["better", "12 slov/min"],
    ]);
    expect(screen.queryByText(/n = /)).not.toBeInTheDocument();
    // The list and the side numbers are behind "Vrátí se příště".
    const more = screen.getByRole("button", { name: /Vrátí se příště: 2 věty/ });
    expect(screen.queryByText("Pomalá věta")).not.toBeInTheDocument();
    fireEvent.click(more);
    expect(screen.getByText("Pomalá věta")).toBeInTheDocument();
    expect(screen.getByText(/Nové věty · splněno 4 z 5 · všechny pokusy: 3 z 5 správně a včas · vyřazeno 1/)).toBeInTheDocument();
  });

  it("a worse number gets a grey arrow, an unchanged one none, and the first session no change at all", () => {
    const { container, rerender } = render(
      <Summary summary={{ ...s, previous: { medianLatencyMs: null, medianWpm: 112.4, medianMsPerRefWord: 800 } }} onAgain={() => {}} onClose={() => {}} />,
    );
    const deltas = () => [...container.querySelectorAll("[data-delta]")].map((d) => [d.getAttribute("data-delta"), d.textContent]);
    expect(deltas()).toEqual([["worse", "0,15 s"]]);
    rerender(<Summary summary={{ ...s, previous: null }} onAgain={() => {}} onClose={() => {}} />);
    expect(deltas()).toEqual([]);
  });

  it("a session of reviews only says so in the headline", () => {
    render(<Summary summary={{ ...s, newItems: 0, newPassedOnTime: 0, excluded: 0 }} onAgain={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "3 z 5 správně a včas" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Vrátí se příště/ }));
    expect(screen.getByText(/Jen opakování · splněno 4 z 5/)).toBeInTheDocument();
  });

  it("text sessions show no tempo; buttons call back", () => {
    let clicked = "";
    render(<Summary summary={{ ...s, inputMode: "text", mode: "quick_answer", toReview: [] }} onAgain={() => (clicked = "again")} onClose={() => (clicked = "close")} />);
    expect(screen.queryByText(/Tempo/)).not.toBeInTheDocument();
    expect(screen.getByText("Do první klávesy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ještě jednu" }));
    expect(clicked).toBe("again");
    fireEvent.click(screen.getByRole("button", { name: "Hotovo" }));
    expect(clicked).toBe("close");
  });
});
