import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnnotatedText, DiffText, sortErrors } from "@/components/trainer/annotate";
import { ErrorNotes, GradeBody, repeatTarget, Verdict } from "@/components/trainer/feedback";
import { Summary, type SessionSummary } from "@/components/trainer/summary";
import type { GradeError } from "@/lib/types";
import { grade } from "./utils";

const err = (span: string, severity: GradeError["severity"], correction = `${span}!`): GradeError => ({
  span,
  category: "article",
  severity,
  correction,
  explanation_cs: `vysvětlení ${span}`,
});

const four = [err("cosmetic one", "cosmetic"), err("noticeable one", "noticeable"), err("blocker", "blocks_understanding"), err("noticeable two", "noticeable")];

describe("GradeBody / ErrorNotes", () => {
  it("highlights at most two errors in the sentence, worst first", () => {
    const text = "blocker and noticeable one and noticeable two and cosmetic one";
    render(<GradeBody grade={grade({ errors: four, minimal_correction: text })} responseText={text} />);
    const sentence = screen.getByText("Co jsi řekl").nextElementSibling as HTMLElement;
    const struck = sentence.querySelectorAll(".line-through");
    expect([...struck].map((s) => s.textContent)).toEqual(["blocker", "noticeable one"]);
    expect(within(sentence).getByText("blocker!")).toBeInTheDocument();
  });

  it("shows two notes and collapses the rest behind a toggle", () => {
    render(<ErrorNotes grade={grade({ errors: four })} />);
    expect(screen.getByText("vysvětlení blocker")).toBeInTheDocument();
    expect(screen.getAllByText("vysvětlení noticeable one").length).toBeGreaterThan(0);
    expect(screen.queryByText("vysvětlení noticeable two")).not.toBeInTheDocument();
    expect(screen.queryByText("vysvětlení cosmetic one")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /Další poznámky/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("(2)");
    fireEvent.click(toggle);
    expect(screen.getByText("vysvětlení noticeable two")).toBeInTheDocument();
    expect(screen.getByText("vysvětlení cosmetic one")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Skrýt další poznámky/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("says so when there are no errors and has no toggle for one error", () => {
    const { rerender } = render(<ErrorNotes grade={grade({ errors: [] })} />);
    expect(screen.getByText("Žádné chyby.")).toBeInTheDocument();
    rerender(<ErrorNotes grade={grade({ errors: [err("x", "noticeable")] })} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the corrected sentence only when it differs", () => {
    const { rerender } = render(<GradeBody grade={grade({ minimal_correction: "We need it." })} responseText="We need it." />);
    expect(screen.queryByText("Tvoje věta opravená")).not.toBeInTheDocument();
    rerender(<GradeBody grade={grade({ minimal_correction: "We need it now." })} responseText="We need it." />);
    expect(screen.getByText("Tvoje věta opravená")).toBeInTheDocument();
    expect(screen.getByText("now.")).toHaveClass("text-accent");
  });
});

describe("AnnotatedText", () => {
  const wrap = (ui: React.ReactNode) => render(<p data-testid="p">{ui}</p>).getByTestId("p");

  it("marks spans case-insensitively and keeps the rest of the text", () => {
    const p = wrap(<AnnotatedText text="We Was late again" errors={[err("we was", "noticeable", "we were")]} />);
    // The correction follows the struck words in the DOM; CSS lifts it above them.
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

  it("DiffText bolds changed words only", () => {
    const p = wrap(<DiffText original="we was late" corrected="We were late" />);
    expect([...p.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["were"]);
  });

  it("sortErrors orders by severity", () => {
    expect(sortErrors(four).map((e) => e.severity)).toEqual(["blocks_understanding", "noticeable", "noticeable", "cosmetic"]);
  });
});

describe("Verdict and repeat target", () => {
  it("shows passed, failed and slow", () => {
    const { rerender } = render(<Verdict passed onTime grade={grade()} />);
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    rerender(<Verdict passed onTime={false} grade={grade()} />);
    expect(screen.getByText("ale pomalu")).toBeInTheDocument();
    rerender(<Verdict passed={false} onTime={false} grade={grade({ meaning: "wrong" })} />);
    expect(screen.getByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByText("jiný význam")).toBeInTheDocument();
  });

  it("repeats the minimal correction unless it is very long", () => {
    expect(repeatTarget(grade({ minimal_correction: "Short one.", natural_simple: "Simple." }))).toBe("Short one.");
    expect(repeatTarget(grade({ minimal_correction: "word ".repeat(31), natural_simple: "Simple." }))).toBe("Simple.");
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
