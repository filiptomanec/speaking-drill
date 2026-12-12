import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { Trainer } from "@/components/trainer/trainer";
import { deferred, installFakeMedia, item, liveStream, mockFetch, result } from "./utils";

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

beforeEach(() => localStorage.clear());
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
    await user.click(await screen.findByRole("button", { name: "Začít pětiminutovku" }));
    expect(await screen.findByText(/1 ze 3 · zbývá 5:00/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Tvoje odpověď anglicky"), "We won't make it by Friday.{Enter}");
    expect(await screen.findByRole("button", { name: "Další věta →" })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000 + 1000);
    });
    expect(screen.getByText(/zbývá 0:00/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dokončit session" }));
    expect(await screen.findByRole("heading", { name: "1 z 1 správně a včas" })).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toEqual(["/api/sessions", "/api/attempts", "/api/sessions/s1/finish"]);
  });
});
