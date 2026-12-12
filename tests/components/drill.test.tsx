import { act, cleanup as cleanupView, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceMs, Drill, MIN_ADVANCE_MS } from "@/components/trainer/drill";
import { updateSettings } from "@/components/trainer/settings";
import { cueMs } from "@/components/trainer/sounds";
import { MAX_RECORDING_MS } from "@/lib/config";
import type { GradeError } from "@/lib/types";
import { deferred, fakeRecorder, grade, installFakeAudio, installFakeSpeech, item, mockFetch, result } from "./utils";

let now = 1000;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderDrill(over: Partial<Parameters<typeof Drill>[0]> = {}) {
  const props = {
    // The simple version is the target itself: no "Moje · Jednoduchá" switch unless a test wants one.
    item: item({ reference_answers: [TARGET, "Friday is not realistic."] }),
    index: 0,
    total: 6,
    sessionId: "sess-1",
    inputMode: "text" as const,
    recorder: fakeRecorder(),
    timeLeft: "4:59",
    timeUp: false,
    onNext: vi.fn(),
    onEnd: vi.fn(),
    ...over,
  };
  const view = render(<Drill {...props} />);
  return Object.assign(props, { rerender: (more: Partial<typeof props>) => view.rerender(<Drill {...props} {...more} />) });
}

const err = (span: string, severity: GradeError["severity"] = "noticeable", correction = `${span}!`): GradeError => ({
  span,
  category: "article",
  severity,
  correction,
  explanation_cs: `vysvětlení ${span}`,
});

/** Typing an answer without user-event (works under fake timers). */
async function typeAnswer(text = "We won't make it") {
  const box = screen.getByLabelText("Tvoje odpověď anglicky");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await act(async () => {});
}

/** The bottom zone: line shape, status word and the main button's form (spec § 5). */
function zone() {
  const line = document.querySelector("[data-testid=ink-line]");
  const button = document.querySelector<HTMLButtonElement>("button[data-primary]");
  return {
    shape: line?.getAttribute("data-shape") ?? null,
    word: screen.getByRole("status").textContent,
    form: button?.getAttribute("data-form") ?? null,
    label: button?.getAttribute("aria-label") ?? null,
  };
}
const ring = () => document.querySelector<SVGElement>("[data-testid=countdown-ring]");
const openDetails = () => fireEvent.click(screen.getByRole("button", { name: "Podrobnosti" }));

const TARGET = "We will not make it by Friday, sorry.";
const withErrors = grade({ errors: [err("won't", "noticeable", "will not")], target_sentence: TARGET });

describe("typing", () => {
  it("blocks paste, measures first key and total time; no example sentence while grading", async () => {
    const pending = deferred<unknown>();
    const { calls } = mockFetch({ "/api/attempts": () => pending.promise });
    renderDrill();
    const box = screen.getByLabelText("Tvoje odpověď anglicky");

    // fireEvent returns false when the handler cancelled the event: the browser won't paste.
    expect(fireEvent.paste(box, { clipboardData: { getData: () => "pasted" } })).toBe(false);
    expect(screen.getByText("Vkládání je vypnuté – piš to sám.")).toBeInTheDocument();
    expect(box).toHaveValue("");

    const user = userEvent.setup();
    now = 2500; // first key 1.5 s after the prompt
    await user.type(box, "We won't make it");
    now = 7000;
    await user.keyboard("{Enter}");

    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({
      sessionId: "sess-1",
      itemId: "item-1",
      inputMode: "text",
      responseText: "We won't make it",
      retried: false,
      typing: { firstKeyMs: 1500, totalMs: 6000, pasteBlocked: 1, keystrokes: "We won't make it".length + 1 },
    });
    expect(screen.getByText("Hodnotím…")).toBeInTheDocument();
    // One sentence at a time: the colleague's example is not shown while waiting any more.
    expect(screen.queryByText("We won't make it by Friday.")).not.toBeInTheDocument();
    await act(async () => pending.resolve(result()));
    expect(await screen.findByText("Splněno")).toBeInTheDocument();
  });

  it("does not submit an empty answer", async () => {
    const { calls } = mockFetch({});
    renderDrill();
    await userEvent.setup().type(screen.getByLabelText("Tvoje odpověď anglicky"), "   {Enter}");
    expect(calls).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Odeslat" })).toBeDisabled();
  });

  it("an API error offers a retry, and the retried answer is flagged so its speed won't count", async () => {
    let n = 0;
    const { calls } = mockFetch({
      "/api/attempts": () => (++n === 1 ? new Response(JSON.stringify({ error: "Denní limit hodnocení (300) je vyčerpaný." }), { status: 429 }) : result()),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByText("Denní limit hodnocení (300) je vyčerpaný.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zkusit znovu" }));
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    await screen.findByText("Splněno");
    expect(calls.map((c) => (c.body as { retried: boolean }).retried)).toEqual([false, true]);
  });
});

describe("the result screen", () => {
  it("shows one target sentence, at most two struck mistakes, and keeps the rest under Podrobnosti", async () => {
    const g = grade({
      errors: [err("We", "cosmetic"), err("won't", "noticeable", "will not"), err("make", "blocks_understanding", "manage")],
      target_sentence: TARGET,
      natural_idiomatic: "Friday's off the table, sorry.",
      meaning: "partial",
      meaning_note_cs: "Chybí omluva.",
    });
    mockFetch({ "/api/attempts": () => result({ grade: g, passed: false, onTime: false }) });
    renderDrill();
    await typeAnswer("We won't make it");

    expect(await screen.findByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByText("Chybí omluva.")).toBeInTheDocument();
    const said = screen.getByText("Napsal jsi").nextElementSibling as HTMLElement;
    // The two worst ones (not the cosmetic "We"), in sentence order.
    expect([...said.querySelectorAll("[data-struck]")].map((s) => s.lastChild?.textContent)).toEqual(["won't", "make"]);
    expect(screen.getByText("Řekni to takhle")).toBeInTheDocument();
    expect(screen.getAllByText(TARGET)).toHaveLength(1);
    expect(screen.queryByText("make it by Friday")).not.toBeInTheDocument(); // the tip waits under Podrobnosti
    // What he answered to stays on screen.
    expect(screen.getByText(item().prompt)).toBeInTheDocument();
    // No second "corrected" block, no other variants up front.
    for (const gone of [
      "Tvoje věta opravená",
      "Jednodušeji",
      "Idiomatičtěji",
      "Friday's off the table, sorry.",
      "We won't make it by Friday.",
      "vysvětlení won't",
    ]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/první úhoz/)).not.toBeInTheDocument();

    openDetails();
    expect(screen.getByRole("dialog", { name: "Podrobnosti" })).toBeInTheDocument();
    expect(screen.getByText("Friday's off the table, sorry.")).toBeInTheDocument();
    expect(screen.getAllByText(TARGET)).toHaveLength(1); // the example is the target here: not repeated
    expect(screen.getByText("vysvětlení We")).toBeInTheDocument();
    expect(screen.getByText(/první úhoz 1,5 s/)).toBeInTheDocument();
    expect(screen.getByText("make it by Friday")).toBeInTheDocument();
  });

  it("with real errors you must repeat the target; a match moves on by itself after a second", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: withErrors }),
      "/api/attempts/att-1/repeat": (b) => ({ passed: (b as { text: string; target: string }).text === TARGET }),
    });
    const props = renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    const next = await screen.findByRole("button", { name: "Další věta" });
    expect(next).toBeDisabled();
    expect(zone()).toMatchObject({ shape: "calm", word: "Teď ty", form: "off" });
    const field = screen.getByLabelText("Napiš tu větu");
    await waitFor(() => expect(field).toHaveFocus());

    await user.type(field, "wrong{Enter}");
    expect(await screen.findByText("Ještě jednou")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "trouble", form: "off" });
    expect(screen.getByText("Napsal jsi: „wrong“")).toBeInTheDocument();
    expect(next).toBeDisabled();
    await user.clear(field);
    await user.type(field, `${TARGET}{Enter}`);
    expect(await screen.findByText("Sedí")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "done", form: "next" });
    expect(screen.getByTestId("target-sentence")).toHaveAttribute("data-state", "ok");
    // The ring counts down the automatic move: long enough to read the sentence.
    expect(ring()!.style.getPropertyValue("--ring-ms")).toBe(`${advanceMs(TARGET)}ms`);
    expect(next).toBeEnabled();
    expect(props.onNext).not.toHaveBeenCalled();
    await waitFor(() => expect(props.onNext).toHaveBeenCalledTimes(1), { timeout: advanceMs(TARGET) + 1500 });
  });

  it("after two failed repeats you may continue; Enter on the empty field moves on", async () => {
    const { calls } = mockFetch({ "/api/attempts": () => result({ grade: withErrors }), "/api/attempts/att-1/repeat": () => ({ passed: false }) });
    const props = renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    const field = await screen.findByLabelText("Napiš tu větu");
    await user.type(field, "one{Enter}");
    await screen.findByText("Ještě jednou");
    await user.clear(field);
    await user.type(field, "two{Enter}");
    expect(await screen.findByText("Jdeme dál")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "calm", form: "next" });
    expect(ring()).toBeNull(); // nothing moves on by itself after failed tries
    expect(screen.getByRole("button", { name: "Další věta" })).toBeEnabled();
    expect(calls.filter((c) => c.url.endsWith("/repeat")).map((c) => c.body)).toEqual([
      { text: "one", target: TARGET },
      { text: "two", target: TARGET },
    ]);
    await user.clear(field);
    await user.type(field, "{Enter}");
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("a correct, natural answer skips the repeat and moves on by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockFetch({ "/api/attempts": () => result() });
    const props = renderDrill({ item: item() }); // its simple version is the answer itself
    await typeAnswer("We won't make it by Friday.");
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(screen.queryByLabelText("Napiš tu větu")).not.toBeInTheDocument();
    // Identical to the answer: no "Řekni to takhle" either.
    expect(screen.queryByText("Řekni to takhle")).not.toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "done", word: "Sedí", form: "next", label: "Další věta" });
    await act(async () => vi.advanceTimersByTime(200));
    expect(ring()!.style.getPropertyValue("--ring-ms")).toBe(`${advanceMs("We won't make it by Friday.")}ms`);
    await act(async () => vi.advanceTimersByTime(advanceMs("We won't make it by Friday.") - 100));
    expect(props.onNext).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(200));
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  describe("Moje · Jednoduchá", () => {
    const SIMPLE = "Sorry, Friday won't work.";
    const withSimple = item({ reference_answers: [SIMPLE, "Friday is not realistic."] });
    const versionSwitch = () => screen.queryByRole("radiogroup", { name: "Verze věty" });
    const checked = () => screen.getByRole("radio", { checked: true }).textContent;
    const shown = () => screen.getByTestId("target-sentence").textContent;

    it("after a failed answer his own sentence comes first, after a passed one the simple one", async () => {
      mockFetch({ "/api/attempts": () => result({ grade: withErrors, passed: false }) });
      renderDrill({ item: withSimple });
      await typeAnswer();
      await screen.findByText("Nesplněno");
      expect(checked()).toBe("Moje");
      expect(shown()).toBe(TARGET);
      cleanupView();

      mockFetch({ "/api/attempts": () => result({ grade: withErrors, passed: true }) });
      renderDrill({ item: withSimple });
      await typeAnswer();
      await screen.findByText("Splněno");
      expect(checked()).toBe("Jednoduchá");
      expect(shown()).toBe(SIMPLE);
    });

    it("a switch by hand is remembered for the next sentences, whatever the verdict", async () => {
      mockFetch({ "/api/attempts": () => result({ grade: withErrors, passed: true }) });
      renderDrill({ item: withSimple });
      await typeAnswer();
      await screen.findByText("Splněno");
      fireEvent.click(screen.getByRole("radio", { name: "Moje" }));
      expect(shown()).toBe(TARGET);
      expect(JSON.parse(localStorage.getItem("drill-settings-v1")!).targetVersion).toBe("own");
      cleanupView();

      renderDrill({ item: withSimple });
      await typeAnswer();
      await screen.findByText("Splněno");
      expect(checked()).toBe("Moje");
    });

    it("the sentence changes in place, and the repeat is checked against the one shown", async () => {
      const { calls } = mockFetch({
        "/api/attempts": () => result({ grade: withErrors, passed: false }),
        "/api/attempts/att-1/repeat": () => ({ passed: true }),
      });
      renderDrill({ item: withSimple });
      await typeAnswer();
      await screen.findByText("Nesplněno");
      // Both versions share one cell, so the block keeps the height of the longer one.
      expect(screen.getByTestId("target-other")).toHaveTextContent(SIMPLE);
      expect(screen.getByTestId("target-other")).toHaveAttribute("aria-hidden", "true");
      fireEvent.click(screen.getByRole("radio", { name: "Jednoduchá" }));
      expect(shown()).toBe(SIMPLE);
      expect(screen.getByTestId("target-other")).toHaveTextContent(TARGET);
      const field = screen.getByLabelText("Napiš tu větu");
      fireEvent.change(field, { target: { value: SIMPLE } });
      fireEvent.submit(field.closest("form")!);
      await screen.findByText("Sedí");
      expect(calls.find((c) => c.url.endsWith("/repeat"))?.body).toEqual({ text: SIMPLE, target: SIMPLE });
      expect(screen.getByTestId("target-sentence")).toHaveAttribute("data-state", "ok");
    });

    it("a clean answer can still show the simple one; his own then has the green underline", async () => {
      vi.useFakeTimers();
      const props = renderDrill({ item: withSimple });
      mockFetch({ "/api/attempts": () => result({ grade: grade({ target_sentence: "We won't make it by Friday." }) }) });
      await typeAnswer("We won't make it by Friday.");
      expect(screen.getByText("Splněno")).toBeInTheDocument();
      expect(shown()).toBe(SIMPLE);
      await act(async () => vi.advanceTimersByTime(cueMs("pass") + 200));
      expect(ring()).not.toBeNull();
      // Touching the switch stops the automatic move on.
      fireEvent.pointerDown(screen.getByRole("radio", { name: "Moje" }));
      fireEvent.click(screen.getByRole("radio", { name: "Moje" }));
      expect(shown()).toBe("We won't make it by Friday.");
      expect(screen.getByTestId("target-sentence")).toHaveAttribute("data-state", "ok");
      expect(ring()).toBeNull();
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(props.onNext).not.toHaveBeenCalled();
    });

    it("no switch when the two say the same or there is no simple version", async () => {
      for (const refs of [["we will not make it by friday sorry"], []]) {
        mockFetch({ "/api/attempts": () => result({ grade: withErrors, passed: false }) });
        renderDrill({ item: item({ reference_answers: refs }) });
        await typeAnswer();
        await screen.findByText("Nesplněno");
        expect(versionSwitch()).toBeNull();
        expect(screen.queryByTestId("target-other")).toBeNull();
        expect(shown()).toBe(TARGET);
        cleanupView();
      }
    });
  });

  it("the clock ticking (a new recorder object and props each second) does not restart the automatic move", async () => {
    // Regression: useRecorder returns a new object on every render, so the timer restarted
    // with every tick of the session clock and never fired.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockFetch({ "/api/attempts": () => result() });
    const props = renderDrill();
    await typeAnswer("We won't make it by Friday.");
    await act(async () => vi.advanceTimersByTime(200));
    for (let s = 0; s < 7; s++) {
      props.rerender({ recorder: { ...props.recorder }, timeLeft: `4:5${s}`, onNext: props.onNext });
      await act(async () => vi.advanceTimersByTime(1000));
    }
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("the automatic move waits as long as the shown sentence takes to read, never under 2.5 s", () => {
    expect(advanceMs("OK.")).toBe(MIN_ADVANCE_MS);
    expect(MIN_ADVANCE_MS).toBeGreaterThanOrEqual(2500);
    const long = "I think we should move the release to next week because the tests are still failing.";
    expect(advanceMs(long)).toBeGreaterThan(5000);
    // The longer of his sentence and the target counts.
    expect(advanceMs("OK.", long)).toBe(advanceMs(long));
  });

  it("after a pass with a target to read, the ring lasts the reading time and a tap anywhere stops it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const long = "We will not be able to finish the whole migration by Friday afternoon.";
    mockFetch({ "/api/attempts": () => result({ grade: grade({ target_sentence: long }) }) });
    const props = renderDrill({ item: item({ reference_answers: [long] }) });
    await typeAnswer("We not finish migration Friday.");
    await act(async () => vi.advanceTimersByTime(200));
    expect(ring()!.style.getPropertyValue("--ring-ms")).toBe(`${advanceMs(long)}ms`);
    expect(advanceMs(long)).toBeGreaterThan(MIN_ADVANCE_MS);
    await act(async () => vi.advanceTimersByTime(MIN_ADVANCE_MS));
    expect(props.onNext).not.toHaveBeenCalled(); // the old 1–2.5 s would have gone by now
    fireEvent.pointerDown(screen.getByTestId("target-sentence"));
    expect(ring()).toBeNull();
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(props.onNext).not.toHaveBeenCalled();
  });

  describe("looking back", () => {
    it("back on a result: the automatic move stops and the drill rests behind the review", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { calls } = mockFetch({ "/api/attempts": () => result() });
      const onReview = vi.fn();
      const props = renderDrill({ index: 2, results: ["ok", "fail"], reviewable: [0, 1], onReview });
      await typeAnswer("We won't make it by Friday.");
      await act(async () => vi.advanceTimersByTime(200));
      expect(ring()).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Předchozí věta" }));
      expect(onReview).toHaveBeenCalledWith(1);
      expect(ring()).toBeNull();
      props.rerender({ reviewing: true });
      // Keys rest while the review is on top.
      fireEvent.keyDown(document.body, { code: "Space", key: " " });
      await act(async () => vi.advanceTimersByTime(20_000));
      expect(props.onNext).not.toHaveBeenCalled();
      props.rerender({ reviewing: false });
      expect(screen.getByText("Splněno")).toBeInTheDocument();
      expect(calls.map((c) => c.url)).toEqual(["/api/attempts"]);
    });

    it("a finished segment opens its sentence; the first sentence has no back", async () => {
      mockFetch({});
      const onReview = vi.fn();
      renderDrill({ index: 0, reviewable: [], onReview });
      expect(screen.getByRole("button", { name: "Předchozí věta" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: /Prohlédnout větu/ })).not.toBeInTheDocument();
    });
  });

  it("any interaction stops the automatic move; Space still moves on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockFetch({ "/api/attempts": () => result() });
    const props = renderDrill();
    await typeAnswer("We won't make it by Friday.");
    await act(async () => vi.advanceTimersByTime(200));
    expect(ring()).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(ring()).toBeNull();
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(props.onNext).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("opening Podrobnosti stops the automatic move", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockFetch({ "/api/attempts": () => result() });
    const props = renderDrill();
    await typeAnswer("We won't make it by Friday.");
    await act(async () => vi.advanceTimersByTime(200));
    openDetails();
    expect(ring()).toBeNull();
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(props.onNext).not.toHaveBeenCalled();
  });

  it("Podrobnosti is a dialog: Esc closes it and the focus returns to the trigger", async () => {
    mockFetch({ "/api/attempts": () => result() });
    const props = renderDrill();
    await typeAnswer();
    const trigger = await screen.findByRole("button", { name: "Podrobnosti" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Podrobnosti" });
    expect(screen.getByRole("button", { name: "Zavřít podrobnosti" })).toHaveFocus();
    expect(dialog).toContainElement(screen.getByRole("button", { name: "Nesouhlasím" }));
    // Space inside the sheet does not move on behind it.
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    expect(props.onNext).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("Enter outside a text field is the main action too", async () => {
    mockFetch({ "/api/attempts": () => result({ grade: withErrors }), "/api/attempts/att-1/repeat": () => ({ passed: false }) });
    renderDrill();
    await typeAnswer();
    const field = await screen.findByLabelText("Napiš tu větu");
    field.blur();
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(field).toHaveFocus(); // the repeat is still due: the main action is to type it
  });

  it("Nesouhlasím shows the second opinion; a failed grading can be retried", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: null, passed: null, onTime: null, gradingError: "Hodnotitel selhal" }),
      "/api/attempts/att-1/grade": () => ({ grade: grade(), passed: true, onTime: true, gradingError: null }),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ meaning: "minor_shift", meaning_note_cs: "Druhý názor sedí." }), passed: true }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByText("Hodnocení se nepovedlo")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "trouble", word: "Hodnocení selhalo", form: "next" });
    await user.click(screen.getByRole("button", { name: "Zkusit znovu" }));
    expect(await screen.findByText("Splněno")).toBeInTheDocument();
    openDetails();
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Druhý názor sedí.")).toBeInTheDocument();
    // The sheet closes so the verdict is seen drawn again; inside, the link is spent.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    openDetails();
    expect(screen.getByRole("button", { name: "Posouzeno znovu" })).toBeDisabled();
  });
});

describe("after Nesouhlasím (regression: the old verdict kept driving the screen)", () => {
  it("a second opinion that passes lifts the mandatory repeat", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: grade({ ...withErrors, meaning: "partial" }), passed: false, onTime: false }),
      "/api/attempts/att-1/dispute": () => ({
        grade: grade({ meaning: "minor_shift", meaning_note_cs: "Druhý názor: v pořádku." }),
        passed: true,
        onTime: true,
      }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta" })).toBeDisabled();
    openDetails();
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Druhý názor: v pořádku.")).toBeInTheDocument();
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(document.querySelector("[data-mark]")).toHaveAttribute("data-mark", "ok"); // the mark is drawn anew
    expect(screen.queryByLabelText("Napiš tu větu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta" })).toBeEnabled();
  });

  it("shows the second opinion's on-time verdict", async () => {
    mockFetch({
      "/api/attempts": () => result({ passed: true, onTime: true }),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ meaning: "minor_shift" }), passed: true, onTime: false }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Podrobnosti" }));
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Druhý názor (silnější model).")).toBeInTheDocument();
    expect(screen.getByText("pomalu", { exact: false })).toHaveClass("text-slow");
  });

  it("a second opinion that fails makes the repeat mandatory", async () => {
    mockFetch({
      "/api/attempts": () => result(),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ ...withErrors, meaning: "partial" }), passed: false, onTime: false }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByRole("button", { name: "Další věta" })).toBeEnabled();
    openDetails();
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByText("Řekni to takhle")).toBeInTheDocument();
    expect(screen.getByLabelText("Napiš tu větu")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta" })).toBeDisabled();
  });

  it("a refused retry of the grading (e.g. daily cap) is shown, not swallowed", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: null, passed: null, onTime: null, gradingError: "Hodnotitel selhal" }),
      "/api/attempts/att-1/grade": () => Response.json({ error: "Denní limit hodnocení (300) je vyčerpaný." }, { status: 429 }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Zkusit znovu" }));
    expect(await screen.findByText(/Denní limit hodnocení/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeEnabled();
  });
});

describe("voice", () => {
  const word = (w: string, start: number) => ({ word: w, start, end: start + 0.2, confidence: 1 });

  /** Transcripts in order: the answer, then each repeat. */
  function voiceRoutes(opts: { repeats?: string[]; repeatPasses?: (text: string) => boolean; grade?: ReturnType<typeof grade>; passed?: boolean } = {}) {
    const transcripts = ["we wont make it", ...(opts.repeats ?? [])];
    return mockFetch({
      "/api/transcribe": () => {
        const text = transcripts.shift() ?? "";
        return { text, words: text ? text.split(" ").map((w, i) => word(w, 0.5 + i * 0.3)) : [] };
      },
      "/api/attempts": () => result({ grade: opts.grade ?? withErrors, passed: opts.passed ?? true }),
      "/api/attempts/att-1/repeat": (b) => ({ passed: (opts.repeatPasses ?? ((t) => t === TARGET))((b as { text: string }).text) }),
      "/api/attempts/att-1/exclude": () => ({ ok: true }),
    });
  }

  it("while the question is read out, the button skips the reading and recording starts (regression: it did nothing)", async () => {
    installFakeSpeech();
    mockFetch({});
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder, item: item({ mode: "quick_answer", prompt: "What did you work on yesterday?" }) });
    expect(await screen.findByText("Poslouchej…")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "reading", form: "skip", label: "Přeskočit čtení" });
    expect(recorder.start).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole("button", { name: "Přeskočit čtení" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Ukončit nahrávání" })).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "recording", word: "Mluv", form: "stop" });
  });

  it("hands-free: verdict tone → target read aloud → beep → the repeat ends on a pause → match → next item", async () => {
    const speech = installFakeSpeech();
    const audio = installFakeAudio();
    const { calls } = voiceRoutes({ repeats: [TARGET] });
    const recorder = fakeRecorder();
    const props = renderDrill({ inputMode: "voice", recorder });

    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    // The answer itself never ends on a pause (thinking pauses are measured).
    expect(recorder.lastStartOptions?.onSpeechEnd).toBeUndefined();
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByText("Splněno")).toBeInTheDocument();

    // The target is read aloud (the dot runs, the underline grows), then the repeat records by itself.
    await waitFor(() => expect(speech.spoken.map((u) => u.text)).toEqual([TARGET]));
    expect(zone()).toMatchObject({ shape: "reading", word: "Poslouchej…", form: "skip", label: "Nahrát hned" });
    expect(screen.getByTestId("target-sentence")).toHaveAttribute("data-state", "playing");
    expect(recorder.start).toHaveBeenCalledTimes(1);
    act(() => speech.finishAll());
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
    expect(recorder.lastStartOptions?.onSpeechEnd).toBeTypeOf("function");
    await waitFor(() => expect(zone()).toMatchObject({ shape: "recording", word: "Teď ty", form: "stop" }));
    expect(screen.getByTestId("target-sentence")).toHaveAttribute("data-state", "idle");

    // A pause after speaking ends it; the transcript matches the target.
    act(() => recorder.speechEnd("speech_end"));
    expect(await screen.findByText("Sedí")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "done", form: "next" });
    expect(ring()!.style.getPropertyValue("--ring-ms")).toBe(`${advanceMs(TARGET)}ms`);
    expect(calls.find((c) => c.url.endsWith("/repeat"))?.body).toEqual({ text: TARGET, target: TARGET });
    await waitFor(() => expect(props.onNext).toHaveBeenCalledTimes(1), { timeout: advanceMs(TARGET) + 1500 });

    // Beep, click, verdict (passed), beep, click, repeat confirmation – in that order.
    const freqs = audio.tones.map((t) => Math.round(t.freq));
    expect(freqs).toEqual([880, 1500, 659, 988, 880, 1500, 1319]);
  });

  it("Jednoduchá after a pass: it is read and repeated; the switch is locked while recording", async () => {
    const SIMPLE = "Sorry, Friday won't work.";
    const speech = installFakeSpeech();
    installFakeAudio();
    const { calls } = voiceRoutes({ repeats: [SIMPLE], repeatPasses: (t) => t === SIMPLE });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder, item: item({ reference_answers: [SIMPLE] }) });
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByText("Splněno")).toBeInTheDocument();
    await waitFor(() => expect(speech.spoken.map((u) => u.text)).toEqual([SIMPLE]));
    act(() => speech.finishAll());
    await waitFor(() => expect(zone()).toMatchObject({ shape: "recording" }));
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
    act(() => recorder.speechEnd("speech_end"));
    expect(await screen.findByText("Sedí")).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith("/repeat"))?.body).toEqual({ text: SIMPLE, target: SIMPLE });
    for (const r of screen.getAllByRole("radio")) expect(r).toBeEnabled();
  });

  it("the beep is left out of the latency (anchors move past it)", async () => {
    installFakeAudio();
    const { calls } = voiceRoutes({ grade: grade(), passed: true });
    const recorder = fakeRecorder();
    recorder.start.mockImplementationOnce(async () => 1300); // recording starts 300 ms after the prompt
    renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await screen.findByText("Splněno");
    const body = calls.find((c) => c.url === "/api/attempts")?.body as { recordingOffsetMs: number };
    expect(body.recordingOffsetMs).toBe(300 - cueMs("start"));
  });

  it("with sounds off nothing plays and the latency anchor stays put", async () => {
    const audio = installFakeAudio();
    updateSettings({ sounds: false });
    const { calls } = voiceRoutes({ grade: grade(), passed: true });
    const recorder = fakeRecorder();
    recorder.start.mockImplementationOnce(async () => 1300);
    renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await screen.findByText("Splněno");
    expect((calls.find((c) => c.url === "/api/attempts")?.body as { recordingOffsetMs: number }).recordingOffsetMs).toBe(300);
    expect(audio.tones).toEqual([]);
    expect(audio.vibrate).not.toHaveBeenCalled();
  });

  it("two failed repeats: the second try starts by itself, then you may move on", async () => {
    const speech = installFakeSpeech();
    voiceRoutes({ repeats: ["nope", "still nope"], repeatPasses: () => false });
    const recorder = fakeRecorder();
    const props = renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await waitFor(() => expect(speech.spoken).toHaveLength(1));
    act(() => speech.finishAll());
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
    act(() => recorder.speechEnd());
    expect(await screen.findByText("Ještě jednou")).toBeInTheDocument();
    expect(screen.getByText(/Slyšel jsem: „nope“/)).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "trouble", form: "record" });
    expect(screen.queryByRole("button", { name: "Další věta" })).not.toBeInTheDocument();

    // Second try: read again, record again, by itself.
    await waitFor(() => expect(speech.spoken).toHaveLength(1), { timeout: 2000 });
    act(() => speech.finishAll());
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(3));
    act(() => recorder.speechEnd());
    expect(await screen.findByText("Jdeme dál")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "calm", form: "next" });
    expect(ring()).toBeNull();
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeInTheDocument(); // a link beside the button
    const next = screen.getByRole("button", { name: "Další věta" });
    expect(next).toBeEnabled();
    await new Promise((r) => setTimeout(r, 900));
    expect(recorder.start).toHaveBeenCalledTimes(3); // no third automatic try
    expect(props.onNext).not.toHaveBeenCalled(); // and no automatic move
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("a repeat is always transcribed; an empty transcript says so, counts no try and waits", async () => {
    const { calls } = voiceRoutes(); // the repeat's transcript is empty
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2)); // no speech synthesis in jsdom: straight to recording
    // However the recording ended (the detector never decides that nobody spoke), it goes to the transcriber.
    act(() => recorder.speechEnd("speech_end"));
    expect(await screen.findByText("Nic jsem neslyšel")).toBeInTheDocument();
    expect(calls.filter((c) => c.url === "/api/transcribe")).toHaveLength(2);
    expect(calls.some((c) => c.url.endsWith("/repeat"))).toBe(false);
    expect(zone()).toMatchObject({ shape: "trouble", form: "record", label: "Zkusit znovu" });
    await new Promise((r) => setTimeout(r, 700));
    expect(recorder.start).toHaveBeenCalledTimes(2); // no automatic retry
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(3));
  });

  it("empty transcripts never block: there is always a way on, and they count no tries", async () => {
    voiceRoutes({ repeats: ["", ""] });
    const recorder = fakeRecorder();
    const props = renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    for (let i = 2; i <= 4; i++) {
      await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(i));
      act(() => recorder.speechEnd("speech_end"));
      expect(await screen.findByText("Nic jsem neslyšel")).toBeInTheDocument();
      // Three empty ones in a row and still "Zkusit znovu", not "Jdeme dál": no try was used up.
      if (i < 4) fireEvent.click(screen.getByRole("button", { name: "Zkusit znovu" }));
    }
    expect(screen.queryByText("Jdeme dál")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Přeskočit" }));
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("with automatic reading and recording off, the repeat waits for the button or Space", async () => {
    const speech = installFakeSpeech();
    updateSettings({ autoPlayTarget: false, autoRecordRepeat: false });
    voiceRoutes({ repeats: [TARGET] });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByRole("button", { name: "Nahrát" })).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "calm", word: "Teď ty", form: "record" });
    await new Promise((r) => setTimeout(r, 500));
    expect(speech.spoken).toHaveLength(0);
    expect(recorder.start).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    await screen.findByRole("button", { name: "Ukončit nahrávání" });
    fireEvent.keyDown(document.body, { code: "Space", key: " " }); // Space ends the repeat by hand
    expect(await screen.findByText("Sedí")).toBeInTheDocument();
  });

  it("the play button reads the target again", async () => {
    const speech = installFakeSpeech();
    updateSettings({ autoPlayTarget: false, autoRecordRepeat: false });
    voiceRoutes();
    renderDrill({ inputMode: "voice" });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    fireEvent.click(await screen.findByRole("button", { name: "Přehrát větu" }));
    expect(speech.spoken.map((u) => u.text)).toEqual([TARGET]);
    expect(screen.getByRole("button", { name: "Zastavit přehrávání" })).toBeInTheDocument();
  });

  it("opening Podrobnosti while the target is read stops the automatic recording", async () => {
    const speech = installFakeSpeech();
    voiceRoutes();
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await waitFor(() => expect(speech.spoken).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Podrobnosti" }));
    await new Promise((r) => setTimeout(r, 300));
    expect(recorder.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Nahrát" })).toBeInTheDocument();
  });

  it("a microphone that fails on the repeat says so and lets you go on (regression: stuck)", async () => {
    voiceRoutes();
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    recorder.start.mockRejectedValueOnce(new Error("NotAllowedError")); // the automatic repeat
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByText("Mikrofon nejede")).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "trouble", form: "next" });
    expect(screen.getByRole("button", { name: "Další věta" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeInTheDocument();
  });

  it("a failed Tohle jsem neřekl shows an error and keeps the attempt (regression: silently marked excluded)", async () => {
    mockFetch({
      "/api/transcribe": () => ({ text: "something", words: [word("something", 0.5)] }),
      "/api/attempts": () => result(),
      "/api/attempts/att-1/exclude": () => Response.json({ error: "db down" }, { status: 500 }),
    });
    renderDrill({ inputMode: "voice" });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await user.click(await screen.findByRole("button", { name: "Podrobnosti" }));
    await user.click(screen.getByRole("button", { name: "Tohle jsem neřekl" }));
    expect(await screen.findByText(/Vyřazení se nepovedlo: db down/)).toBeInTheDocument();
    expect(screen.queryByText("Vyřazeno")).not.toBeInTheDocument();
  });

  it("stops a forgotten recording after the limit and says so", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    mockFetch({
      "/api/transcribe": () => ({ text: "we will not make it by friday", words: [word("we", 0.5)] }),
      "/api/attempts": () => result(),
    });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    await act(async () => {});
    expect(recorder.start).toHaveBeenCalled();
    expect(screen.getByText("Mluv")).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(MAX_RECORDING_MS - 1000);
    });
    expect(recorder.stop).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    expect(await screen.findByText("Splněno")).toBeInTheDocument();
    expect(screen.getByText(/Nahrávání se po 90 s zastavilo samo/)).toBeInTheDocument();
  });

  it("empty transcript → record again; the second try is marked as retried", async () => {
    let n = 0;
    const { calls } = mockFetch({
      "/api/transcribe": () => (++n === 1 ? { text: " ", words: [] } : { text: "we will not make it", words: [word("we", 0.5)] }),
      // Like the real route: the retried flag comes back in the metrics.
      "/api/attempts": (b) => result({ metrics: { ...result().metrics, retried: (b as { retried: boolean }).retried } }),
    });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByText(/Nic jsem neslyšel/)).toBeInTheDocument();
    expect(zone()).toMatchObject({ shape: "trouble", form: "record", label: "Nahrát znovu" });
    await user.click(screen.getByRole("button", { name: "Nahrát znovu" }));
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await screen.findByText("Splněno");
    const attempt = calls.find((c) => c.url === "/api/attempts");
    expect(attempt?.body).toMatchObject({ inputMode: "voice", retried: true, responseText: "we will not make it" });
    await user.click(screen.getByRole("button", { name: "Podrobnosti" }));
    expect(screen.getByText("Opakovaný pokus: rychlost se do statistik nepočítá.")).toBeInTheDocument();
  });

  it("Tohle jsem neřekl stops the repeat, excludes the attempt; you go on or record again", async () => {
    const { calls } = voiceRoutes();
    const recorder = fakeRecorder();
    const onOutcome = vi.fn();
    const props = renderDrill({ inputMode: "voice", recorder, onOutcome });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2)); // the repeat is recording
    expect(onOutcome).toHaveBeenLastCalledWith("ok");
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: "Tohle jsem neřekl" }));
    expect(recorder.cancel).toHaveBeenCalled();
    expect(await screen.findByText("Vyřazeno")).toBeInTheDocument();
    expect(document.querySelector("[data-mark]")).toBeNull();
    expect(onOutcome).toHaveBeenLastCalledWith("excluded"); // the progress segment turns grey
    expect(calls.some((c) => c.url === "/api/attempts/att-1/exclude")).toBe(true);
    expect(zone()).toMatchObject({ form: "next" });
    // "Nahrát znovu" records the item again; Space goes on.
    fireEvent.click(screen.getByRole("button", { name: "Nahrát znovu" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(3));
    expect(onOutcome).toHaveBeenLastCalledWith(null);
    expect(props.onNext).not.toHaveBeenCalled();
  });

  it("Space after Tohle jsem neřekl moves on", async () => {
    voiceRoutes();
    const recorder = fakeRecorder();
    const props = renderDrill({ inputMode: "voice", recorder });
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: "Tohle jsem neřekl" }));
    await screen.findByText("Vyřazeno");
    fireEvent.keyDown(document.body, { code: "Space", key: " " });
    expect(props.onNext).toHaveBeenCalledTimes(1);
  });

  it("back while recording asks first; Nahrávat dál keeps the recording", async () => {
    const { calls } = mockFetch({});
    const recorder = fakeRecorder();
    const onReview = vi.fn();
    renderDrill({ inputMode: "voice", recorder, index: 1, results: ["ok"], reviewable: [0], onReview });
    await screen.findByRole("button", { name: "Ukončit nahrávání" });
    fireEvent.click(screen.getByRole("button", { name: "Předchozí věta" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Nahrávání se zahodí.");
    // Space does not end the recording behind the question.
    fireEvent.keyDown(window, { code: "Space" });
    fireEvent.click(screen.getByRole("button", { name: "Nahrávat dál" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onReview).not.toHaveBeenCalled();
    expect(recorder.cancel).not.toHaveBeenCalled();
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Ukončit nahrávání" })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("Zahodit a vrátit se throws the recording away unsent; back from the review the question starts again, its speed not counted", async () => {
    const { calls } = mockFetch({
      "/api/transcribe": () => ({ text: "we wont make it", words: [word("we", 0.5)] }),
      "/api/attempts": () => result(),
    });
    const recorder = fakeRecorder();
    const onReview = vi.fn();
    const props = renderDrill({ inputMode: "voice", recorder, index: 1, results: ["ok"], reviewable: [0], onReview });
    await screen.findByRole("button", { name: "Ukončit nahrávání" });
    fireEvent.click(screen.getByRole("button", { name: "Prohlédnout větu 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Zahodit a vrátit se" }));
    expect(onReview).toHaveBeenCalledWith(0);
    expect(recorder.cancel).toHaveBeenCalled();
    expect(recorder.stop).not.toHaveBeenCalled();
    props.rerender({ reviewing: true });
    await act(async () => {});
    expect(calls).toHaveLength(0);
    expect(recorder.start).toHaveBeenCalledTimes(1);

    props.rerender({ reviewing: false });
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await screen.findByText("Splněno");
    expect(calls.map((c) => c.url)).toEqual(["/api/transcribe", "/api/attempts"]);
    expect((calls[1].body as { retried: boolean }).retried).toBe(true);
  });

  it("Space finishes the recording", async () => {
    mockFetch({ "/api/transcribe": () => ({ text: "", words: [] }) });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    await screen.findByRole("button", { name: "Ukončit nahrávání" });
    fireEvent.keyDown(window, { code: "Space" });
    await waitFor(() => expect(recorder.stop).toHaveBeenCalled());
  });

  it("the header: one row with the end button, the progress with results and the time", async () => {
    mockFetch({});
    renderDrill({ inputMode: "voice", index: 2, total: 5, results: ["ok", "slow"] });
    expect(screen.getByRole("button", { name: "Ukončit trénink" })).toBeInTheDocument();
    const bar = screen.getByRole("img", { name: "Věta 3 z 5" });
    expect([...bar.children].map((c) => c.getAttribute("data-seg"))).toEqual(["ok", "slow", "current", "todo", "todo"]);
    expect(screen.getByText("4:59")).toBeInTheDocument();
    expect(screen.queryByText(/ze 5/)).not.toBeInTheDocument();
  });

  it("the sound toggle in the header is remembered", async () => {
    mockFetch({});
    renderDrill({ inputMode: "voice" });
    const toggle = screen.getByRole("button", { name: "Zvuky" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(JSON.parse(localStorage.getItem("drill-settings-v1")!)).toMatchObject({ sounds: false });
  });
});
