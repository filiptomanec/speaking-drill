import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Drill } from "@/components/trainer/drill";
import { MAX_RECORDING_MS } from "@/lib/config";
import { deferred, fakeRecorder, grade, item, mockFetch, result } from "./utils";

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
    item: item(),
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
  render(<Drill {...props} />);
  return props;
}

describe("typing", () => {
  it("blocks paste, measures first key and total time, and shows the reference while grading", async () => {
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
    // Reference answer right away, verdict after grading.
    expect(screen.getByText("Hodnotím…")).toBeInTheDocument();
    expect(screen.getByText("We won't make it by Friday.")).toBeInTheDocument();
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

describe("feedback step", () => {
  it("with real errors you must repeat the sentence before moving on (text)", async () => {
    const g = grade({ errors: [{ span: "won't", category: "tense", severity: "noticeable", correction: "will not", explanation_cs: "x" }] });
    mockFetch({ "/api/attempts": () => result({ grade: g }), "/api/attempts/att-1/repeat": (b) => ({ passed: (b as { text: string }).text === g.minimal_correction }) });
    const props = renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    const next = await screen.findByRole("button", { name: "Další věta →" });
    expect(next).toBeDisabled();
    expect(screen.getByText("Teď to řekni správně")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Napiš opravenou větu"), "wrong{Enter}");
    expect(await screen.findByText(/Ještě to nesedí/)).toBeInTheDocument();
    expect(next).toBeDisabled();
    await user.clear(screen.getByLabelText("Napiš opravenou větu"));
    await user.type(screen.getByLabelText("Napiš opravenou větu"), `${g.minimal_correction}{Enter}`);
    expect(await screen.findByText(/Sedí/)).toBeInTheDocument();
    expect(next).toBeEnabled();
    await user.click(next);
    expect(props.onNext).toHaveBeenCalled();
  });

  it("Nesouhlasím shows the second opinion; a failed grading can be retried", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: null, passed: null, onTime: null, gradingError: "Hodnotitel selhal" }),
      "/api/attempts/att-1/grade": () => ({ grade: grade(), passed: true, onTime: true, gradingError: null }),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ meaning_note_cs: "Druhý názor sedí." }), passed: true }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByText("Hodnocení se nepovedlo")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zkusit ohodnotit znovu" }));
    expect(await screen.findByText("Splněno")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Druhý názor sedí.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Posouzeno znovu" })).toBeDisabled();
  });
});

describe("after Nesouhlasím (regression: the old verdict kept driving the screen)", () => {
  const noticeable = grade({
    errors: [{ span: "won't", category: "tense", severity: "noticeable", correction: "will not", explanation_cs: "x" }],
  });

  it("a second opinion that passes lifts the mandatory repeat", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: grade({ ...noticeable, meaning: "partial" }), passed: false, onTime: false }),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ meaning_note_cs: "Druhý názor: v pořádku." }), passed: true, onTime: true }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta →" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Druhý názor: v pořádku.")).toBeInTheDocument();
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(screen.getByText("Zopakuj si to nahlas (nepovinné)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta →" })).toBeEnabled();
  });

  it("shows the second opinion's on-time verdict", async () => {
    mockFetch({
      "/api/attempts": () => result({ passed: true, onTime: true }),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ meaning: "minor_shift" }), passed: true, onTime: false }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Posouzeno znovu")).toBeInTheDocument();
    expect(screen.getByText("ale pomalu")).toBeInTheDocument();
  });

  it("a second opinion that fails makes the repeat mandatory", async () => {
    mockFetch({
      "/api/attempts": () => result(),
      "/api/attempts/att-1/dispute": () => ({ grade: grade({ ...noticeable, meaning: "partial" }), passed: false, onTime: false }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    expect(await screen.findByRole("button", { name: "Další věta →" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Nesouhlasím" }));
    expect(await screen.findByText("Nesplněno")).toBeInTheDocument();
    expect(screen.getByText("Teď to řekni správně")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Další věta →" })).toBeDisabled();
  });

  it("a refused retry of the grading (e.g. daily cap) is shown, not swallowed", async () => {
    mockFetch({
      "/api/attempts": () => result({ grade: null, passed: null, onTime: null, gradingError: "Hodnotitel selhal" }),
      "/api/attempts/att-1/grade": () => Response.json({ error: "Denní limit hodnocení (300) je vyčerpaný." }, { status: 429 }),
    });
    renderDrill();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Zkusit ohodnotit znovu" }));
    expect(await screen.findByText(/Denní limit hodnocení/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zkusit ohodnotit znovu" })).toBeEnabled();
  });
});

describe("voice", () => {
  it("while the question is read out, the button skips the reading and recording starts (regression: it did nothing)", async () => {
    const spoken: { onend: (() => void) | null; onerror: (() => void) | null }[] = [];
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
    );
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [],
      speak: (u: (typeof spoken)[number]) => spoken.push(u),
      cancel: () => spoken.forEach((u) => u.onerror?.()), // browsers end a cancelled utterance with an error
    });
    mockFetch({});
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder, item: item({ mode: "quick_answer", prompt: "What did you work on yesterday?" }) });
    expect(await screen.findByText("Poslouchej otázku…")).toBeInTheDocument();
    expect(recorder.start).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole("button", { name: "Přeskočit čtení otázky" }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Ukončit nahrávání" })).toBeInTheDocument();
  });

  it("a microphone that fails on the repeat says so and lets you go on (regression: stuck)", async () => {
    mockFetch({
      "/api/transcribe": () => ({ text: "we will not make it", words: [{ word: "we", start: 0.5, end: 0.7, confidence: 1 }] }),
      "/api/attempts": () =>
        result({ grade: grade({ errors: [{ span: "x", category: "other", severity: "noticeable", correction: "y", explanation_cs: "" }] }) }),
    });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    const next = await screen.findByRole("button", { name: "Další věta →" });
    expect(next).toBeDisabled();

    recorder.start.mockRejectedValueOnce(new Error("NotAllowedError"));
    await user.click(screen.getByRole("button", { name: "Řekni to znovu, správně" }));
    expect(await screen.findByText(/Mikrofon se nepodařilo spustit/)).toBeInTheDocument();
    expect(next).toBeEnabled();
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeInTheDocument();
  });

  it("a failed Tohle jsem neřekl shows an error and keeps the attempt (regression: silently marked excluded)", async () => {
    mockFetch({
      "/api/transcribe": () => ({ text: "something", words: [{ word: "something", start: 0.5, end: 0.7, confidence: 1 }] }),
      "/api/attempts": () => result(),
      "/api/attempts/att-1/exclude": () => Response.json({ error: "db down" }, { status: 500 }),
    });
    renderDrill({ inputMode: "voice" });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await user.click(await screen.findByRole("button", { name: "Tohle jsem neřekl" }));
    expect(await screen.findByText(/Vyřazení se nepovedlo: db down/)).toBeInTheDocument();
    expect(screen.queryByText(/Pokus je vyřazený ze statistik/)).not.toBeInTheDocument();
  });

  it("stops a forgotten recording after the limit and says so", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    mockFetch({
      "/api/transcribe": () => ({ text: "we will not make it by friday", words: [{ word: "we", start: 0.5, end: 0.7, confidence: 1 }] }),
      "/api/attempts": () => result(),
    });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    await act(async () => {});
    expect(recorder.start).toHaveBeenCalled();
    expect(screen.getByText(/Poslouchám/)).toBeInTheDocument();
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
    expect(screen.getByRole("status")).toHaveTextContent("Nahrávání se po 90 s zastavilo samo");
  });

  it("empty transcript → record again; the second try is marked as retried", async () => {
    let n = 0;
    const { calls } = mockFetch({
      "/api/transcribe": () => (++n === 1 ? { text: " ", words: [] } : { text: "we will not make it", words: [{ word: "we", start: 0.5, end: 0.7, confidence: 1 }] }),
      // Like the real route: the retried flag comes back in the metrics.
      "/api/attempts": (b) => result({ metrics: { ...result().metrics, retried: (b as { retried: boolean }).retried } }),
    });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    expect(await screen.findByText(/Nic jsem neslyšel/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nahrát znovu" }));
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await screen.findByText("Splněno");
    const attempt = calls.find((c) => c.url === "/api/attempts");
    expect(attempt?.body).toMatchObject({ inputMode: "voice", retried: true, responseText: "we will not make it" });
    expect(screen.getByText("Opakovaný pokus: rychlost se do statistik nepočítá.")).toBeInTheDocument();
  });

  it("Tohle jsem neřekl excludes the attempt and offers to record again", async () => {
    const { calls } = mockFetch({
      "/api/transcribe": () => ({ text: "something I never said", words: [{ word: "something", start: 0.5, end: 0.7, confidence: 1 }] }),
      "/api/attempts": () => result({ grade: grade({ errors: [{ span: "x", category: "other", severity: "noticeable", correction: "y", explanation_cs: "" }] }) }),
      "/api/attempts/att-1/exclude": () => ({ ok: true }),
    });
    renderDrill({ inputMode: "voice" });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ukončit nahrávání" }));
    await user.click(await screen.findByRole("button", { name: "Tohle jsem neřekl" }));
    expect(await screen.findByText(/Pokus je vyřazený ze statistik/)).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/attempts/att-1/exclude")).toBe(true);
    // Excluded attempts don't block moving on.
    expect(screen.getByRole("button", { name: "Další věta →" })).toBeEnabled();
  });

  it("Space finishes the recording", async () => {
    mockFetch({ "/api/transcribe": () => ({ text: "", words: [] }) });
    const recorder = fakeRecorder();
    renderDrill({ inputMode: "voice", recorder });
    await screen.findByRole("button", { name: "Ukončit nahrávání" });
    fireEvent.keyDown(window, { code: "Space" });
    await waitFor(() => expect(recorder.stop).toHaveBeenCalled());
  });
});
