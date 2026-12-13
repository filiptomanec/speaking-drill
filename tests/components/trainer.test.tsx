import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { Trainer } from "@/components/trainer/trainer";
import { deferred, installFakeAudio, installFakeMedia, item, liveStream, mockFetch, result } from "./utils";

const SETTINGS = "Změnit délku, režim a zvuk";

const summary = {
  attempts: 1,
  excluded: 0,
  passed: 1,
  passedOnTime: 1,
  newItems: 1,
  newPassedOnTime: 1,
  medianLatencyMs: 1000,
  medianWpm: null,
  medianMsPerRefWord: 900,
  latencyN: 1,
  wpmN: 0,
  msPerRefWordN: 1,
  toReview: [],
};

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("starting a voice session", () => {
  it("asks for the microphone before the session and the first prompt exist", async () => {
    const mic = deferred<unknown>();
    installFakeMedia(() => mic.promise);
    const { calls } = mockFetch({
      "/api/sessions": () => ({ sessionId: "s1", items: [item()], dueCount: 0 }),
      "/api/transcribe": () => ({ text: "", words: [] }),
    });
    render(<Trainer />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Začít/ }));
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    expect(screen.queryByText("„Nestihneme to do pátku.“")).not.toBeInTheDocument();

    await act(async () => mic.resolve(liveStream()));
    expect(await screen.findByText("„Nestihneme to do pátku.“")).toBeInTheDocument();
    expect(calls[0].url).toBe("/api/sessions");
    // The stream is reused, not requested again for the first recording.
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("a denied microphone shows a Czech message and no session starts", async () => {
    installFakeMedia(() => Promise.reject(new Error("NotAllowedError")));
    const { calls } = mockFetch({});
    render(<Trainer />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Začít/ }));
    expect(await screen.findByText(/Nemám přístup k mikrofonu/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe("session time", () => {
  it("when time runs out the next step ends the session and shows the summary", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
    localStorage.setItem("drill-prefs-v1", JSON.stringify({ minutes: 5, mode: "translation", inputMode: "text" }));
    const { calls } = mockFetch({
      "/api/sessions": () => ({ sessionId: "s1", items: [item(), item({ id: "item-2", prompt: "Druhá věta." }), item({ id: "item-3" })], dueCount: 0 }),
      "/api/attempts": () => result(),
      "/api/sessions/s1/finish": () => summary,
    });
    render(<Trainer />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole("button", { name: "Začít · 5 min" }));
    expect(await screen.findByRole("img", { name: "Věta 1 z 3" })).toBeInTheDocument();
    expect(screen.getByLabelText("Zbývá 5:00")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it by Friday.{Enter}");
    expect(await screen.findByRole("button", { name: "Další věta" })).toBeInTheDocument();
    // The first segment of the progress now carries the result.
    const bar = screen.getByRole("img", { name: "Věta 1 z 3" });
    expect(bar.children[0]).toHaveAttribute("data-seg", "current-ok");

    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000 + 1000);
    });
    expect(screen.getByLabelText("Zbývá 0:00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dokončit session" }));
    expect(await screen.findByRole("heading", { name: "1 z 1 správně a včas" })).toBeInTheDocument();
    expect(screen.getByText("Hotovo · 5 minut · 1 věta")).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toEqual(["/api/sessions", "/api/attempts", "/api/sessions/s1/finish"]);
  });
});

describe("ending a session", () => {
  it("a failed summary request says so on the start screen (regression: blank or silently lost)", async () => {
    localStorage.setItem("drill-prefs-v1", JSON.stringify({ minutes: 5, mode: "translation", inputMode: "text" }));
    mockFetch({
      "/api/sessions": () => ({ sessionId: "s1", items: [item()], dueCount: 0 }),
      "/api/sessions/s1/finish": () => Response.json({ error: "db down" }, { status: 500 }),
    });
    render(<Trainer />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Začít · 5 min" }));
    await user.click(await screen.findByRole("button", { name: "Ukončit trénink" }));
    expect(await screen.findByText(/Shrnutí se nepovedlo načíst \(db down\)\. Odpovědi jsou uložené\./)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Co dnes potrénuješ?" })).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
  });
});

describe("home data streaming in (regression: choices lost when the data arrived)", () => {
  it("choices made before the due count arrives survive its arrival", async () => {
    const due = deferred<Partial<Record<"translation" | "quick_answer", number>>>();
    // A component that suspends needs an awaited act (React's rule for use() in tests).
    await act(async () => {
      render(<Trainer duePromise={due.promise} />);
    });
    // Clicks inside an awaited act too: userEvent's own wrapper leaves React's retry of
    // the suspended part outside act, where it never flushes in jsdom.
    await act(async () => screen.getByRole("button", { name: SETTINGS }).click());
    await act(async () => screen.getByRole("radio", { name: "5 min" }).click());
    expect(screen.getByRole("button", { name: "Začít · 5 min" })).toBeInTheDocument();

    await act(async () => due.resolve({ translation: 3 }));
    expect(await screen.findByText(/Vrátí se 3 věty z minula/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "5 min" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Začít · 5 min" })).toBeInTheDocument();
  });

  it("the home page renders the trainer directly, not as a Suspense fallback that gets replaced", async () => {
    vi.resetModules();
    vi.doMock("@/lib/server/stats-data", () => ({
      loadHomeData: () => new Promise(() => {}),
      loadStatAttempts: () => new Promise(() => {}),
    }));
    const { default: HomePage } = await import("@/app/(app)/page");
    const { Trainer: FreshTrainer } = await import("@/components/trainer/trainer");
    const el = HomePage();
    expect(el.type).toBe(FreshTrainer);
    expect(el.props.duePromise).toBeInstanceOf(Promise);
    vi.doUnmock("@/lib/server/stats-data");
  });
});

describe("the start screen", () => {
  it("three segmented choices work as radio groups with arrow keys, and the button says how long", async () => {
    mockFetch({});
    render(<Trainer />);
    await userEvent.setup().click(screen.getByRole("button", { name: SETTINGS }));
    const minutes = screen.getByRole("radiogroup", { name: "Délka" });
    const ten = screen.getByRole("radio", { name: "10 min" }); // the default
    expect(ten).toHaveAttribute("aria-checked", "true");
    expect(ten).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: "5 min" })).toHaveAttribute("tabindex", "-1");
    ten.focus();
    await userEvent.setup().keyboard("{ArrowLeft}");
    const five = screen.getByRole("radio", { name: "5 min" });
    expect(five).toHaveAttribute("aria-checked", "true");
    expect(five).toHaveFocus();
    expect(minutes).toContainElement(five);
    expect(screen.getByRole("button", { name: "Začít · 5 min" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("radio", { name: "Textem" }));
    expect(JSON.parse(localStorage.getItem("drill-prefs-v1")!)).toMatchObject({ minutes: 5, inputMode: "text" });
  });
});

describe("the settings panel", () => {
  it("shows the daily training on the card, closes with Hotovo or Escape, and the card follows the choices", async () => {
    mockFetch({});
    render(<Trainer />);
    const user = userEvent.setup();
    expect(screen.getByText("Bleskový překlad · hlasem · 10 min")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: SETTINGS }));
    const dialog = screen.getByRole("dialog", { name: "Denní trénink" });
    expect(window.location.search).toBe("?screen=settings");
    await user.click(screen.getByRole("radio", { name: "Textem" }));
    await user.click(screen.getByRole("radio", { name: "20 min" }));
    await user.click(within(dialog).getByRole("button", { name: "Hotovo" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Bleskový překlad · textem · 20 min")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Začít · 20 min" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: SETTINGS }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the longer exercises open their own start screen, and the arrow goes back", async () => {
    mockFetch({});
    render(<Trainer />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Rozhovor/ }));
    expect(screen.getByRole("heading", { name: "Rozhovor" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trénink" }));
    expect(screen.getByRole("heading", { name: "Co dnes potrénuješ?" })).toBeInTheDocument();
  });
});

describe("sound and automation settings", () => {
  it("can be switched off on the start screen and are remembered", async () => {
    mockFetch({});
    render(<Trainer />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: SETTINGS }));
    const sounds = screen.getByRole("checkbox", { name: /Zvuky/ });
    const read = screen.getByRole("checkbox", { name: /Přečíst „Řekni to takhle“ nahlas/ });
    const record = screen.getByRole("checkbox", { name: /Nahrávat zopakování samo/ });
    // On by default.
    expect([sounds, read, record].map((c) => (c as HTMLInputElement).checked)).toEqual([true, true, true]);
    await user.click(record);
    await user.click(sounds);
    expect(JSON.parse(localStorage.getItem("drill-settings-v1")!)).toEqual({
      sounds: false,
      autoPlayTarget: true,
      autoRecordRepeat: false,
      targetVersion: null,
    });
  });

  it("the start tap unlocks Web Audio (iOS plays nothing that a tap did not start)", async () => {
    const audio = installFakeAudio();
    installFakeMedia(() => new Promise(() => {}));
    mockFetch({});
    render(<Trainer />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Začít/ }));
    expect(audio.instances[0]?.resume).toHaveBeenCalled();
    expect(audio.instances[0]?.silentSamples).toBe(1);
  });
});

describe("looking back at earlier sentences", () => {
  function session() {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
    localStorage.setItem("drill-prefs-v1", JSON.stringify({ minutes: 5, mode: "translation", inputMode: "text" }));
    let n = 0;
    return mockFetch({
      "/api/sessions": () => ({
        sessionId: "s1",
        items: [item(), item({ id: "item-2", prompt: "Druhá věta.", context: "Standup." }), item({ id: "item-3", prompt: "Třetí věta." })],
        dueCount: 0,
      }),
      "/api/attempts": () => result({ attemptId: `att-${++n}` }),
    });
  }

  it("goes back two sentences and forward, sends nothing, keeps the clock and the current sentence as they were", async () => {
    const { calls } = session();
    render(<Trainer />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole("button", { name: "Začít · 5 min" }));
    // The first sentence has nothing before it.
    expect(screen.getByRole("button", { name: "Předchozí věta" })).toBeDisabled();

    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it by Friday.{Enter}");
    await user.click(await screen.findByRole("button", { name: "Další věta" }));
    await user.type(await screen.findByLabelText("Tvoje odpověď anglicky"), "We will not make it on Friday.{Enter}");
    await user.click(await screen.findByRole("button", { name: "Další věta" }));
    expect(await screen.findByText("„Třetí věta.“")).toBeInTheDocument();
    // Half an answer to the current sentence.
    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We half");
    const sent = calls.length;
    const clock = screen.getByLabelText(/^Zbývá/).getAttribute("aria-label");

    await user.click(screen.getByRole("button", { name: "Předchozí věta" }));
    expect(await screen.findByText("Věta 2 z 3 · prohlížíš")).toBeInTheDocument();
    expect(screen.getByText(/^Druhá věta\.$/)).toBeInTheDocument();
    expect(screen.getByText("Standup.")).toBeInTheDocument();
    expect(screen.getByText("Splněno")).toBeInTheDocument();
    expect(screen.getByTestId("target-sentence")).toHaveTextContent("We won't make it by Friday.");
    // The clock stands while he looks.
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(screen.getAllByLabelText(clock!).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Předchozí věta" }));
    expect(await screen.findByText("Věta 1 z 3 · prohlížíš")).toBeInTheDocument();
    expect(screen.getByText(/^Nestihneme to do pátku\.$/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Předchozí věta" }).at(-1)).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Následující" }));
    expect(await screen.findByText("Věta 2 z 3 · prohlížíš")).toBeInTheDocument();
    // A finished segment of the progress opens its sentence too.
    await user.click(screen.getByRole("button", { name: "Prohlédnout větu 1" }));
    expect(await screen.findByText("Věta 1 z 3 · prohlížíš")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Zpět na větu 3" }));
    expect(screen.queryByText(/prohlížíš/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Tvoje odpověď anglicky")).toHaveValue("We half");
    expect(calls.length).toBe(sent);
    expect(screen.getByLabelText(clock!)).toBeInTheDocument();
  });
});
