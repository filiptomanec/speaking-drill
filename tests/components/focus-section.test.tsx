import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FocusSection } from "@/components/focus-section";
import type { FocusView } from "@/lib/server/focus";

const NOW = new Date("2026-12-12T20:00:00Z");
type Ready = Extract<FocusView, { state: "ready" }>;

const view = (over: Partial<Ready> = {}): Ready => ({
  state: "ready",
  window: { from: new Date(NOW.getTime() - 7 * 86400000), to: NOW, attempts: Array(24).fill(null), idle: false },
  cards: [
    {
      key: "cat:preposition",
      title: "Předložky",
      count: 3,
      examples: [{ attemptId: "a1", itemId: "i1", span: "until tomorrow", correction: "by tomorrow", explanation: "Uložené vysvětlení.", category: "preposition" }],
      rule: ["*by* Friday = nejpozději v pátek"],
      practiceIds: ["i1"],
    },
  ],
  fromAi: true,
  fixes: [],
  phrases: { used: 1, total: 24, unused: [], avoided: 0, practiceIds: [] },
  situations: [],
  summary: { state: "ready", text: "Shrnutí.", at: NOW },
  budget: { spentUsd: 0.0318, limitUsd: 2, exhausted: false, resetsAt: new Date("2026-12-31T23:00:00Z") },
  lastAiAt: NOW,
  ...over,
});

describe("Na co se zaměřit · AI budget", () => {
  it("shows this month's spend quietly", () => {
    render(<FocusSection view={view()} input="voice" />);
    expect(screen.getByTestId("focus-budget").textContent).toBe("Tipy od AI: 0,03 z 2 USD tento měsíc");
    expect(screen.getByTestId("focus-budget").hasAttribute("data-exhausted")).toBe(false);
  });

  it("spent with counted cards: says the cards run without AI and when it renews", () => {
    render(<FocusSection view={view({ fromAi: false, lastAiAt: null, budget: { spentUsd: 1.9, limitUsd: 2, exhausted: true, resetsAt: new Date("2026-12-31T23:00:00Z") } })} input="voice" />);
    const note = screen.getByTestId("focus-budget");
    expect(note.hasAttribute("data-exhausted")).toBe(true);
    expect(note.textContent).toContain("Rozpočet na tipy od AI je vyčerpaný (1,90 z 2 USD tento měsíc).");
    expect(note.textContent).toContain("Karty teď běží bez AI");
    expect(note.textContent).toContain("Rozpočet se obnoví 1. ledna.");
  });

  it("spent with an earlier AI rundown: those cards stay, nothing new until it renews", () => {
    render(<FocusSection view={view({ budget: { spentUsd: 2.01, limitUsd: 2, exhausted: true, resetsAt: new Date("2026-12-31T23:00:00Z") } })} input="voice" />);
    const note = screen.getByTestId("focus-budget");
    expect(note.textContent).toContain("2,01 z 2 USD");
    expect(note.textContent).toContain("Nové rozbory od AI se nedělají, karty jsou z posledního rozboru (12. 12.).");
  });

  it("no line without the AI part", () => {
    render(<FocusSection view={view({ budget: null, summary: { state: "none", reason: "no_ai" } })} input="voice" />);
    expect(screen.queryByTestId("focus-budget")).toBeNull();
  });
});
