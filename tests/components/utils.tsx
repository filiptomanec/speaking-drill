import { vi } from "vitest";
import type { StartOptions } from "@/components/trainer/use-recorder";
import type { SpeechEndEvent } from "@/lib/speech-end";
import type { AttemptResult, Grade, Item } from "@/lib/types";

export const item = (over: Partial<Item> = {}): Item => ({
  id: "item-1",
  mode: "translation",
  prompt: "Nestihneme to do pátku.",
  context: "Plánování sprintu.",
  situation: "planning",
  communicative_function: "estimate",
  grammar_target: "",
  level: 2,
  meaning_units: [],
  reference_answers: ["We won't make it by Friday.", "Friday is not realistic."],
  target_phrase: "make it by Friday",
  tags: [],
  ...over,
});

export const grade = (over: Partial<Grade> = {}): Grade => ({
  meaning: "full",
  meaning_note_cs: "Význam sedí.",
  errors: [],
  naturalness: "natural",
  target_sentence: "We won't make it by Friday.",
  natural_idiomatic: "Friday is not realistic.",
  phrase_to_remember: { phrase: "make it by Friday", explanation_cs: "stihnout do" },
  avoided_hard_part: false,
  avoided_note_cs: "",
  ...over,
});

export const result = (over: Partial<AttemptResult> = {}): AttemptResult => ({
  attemptId: "att-1",
  passed: true,
  onTime: true,
  grade: grade(),
  gradingError: null,
  metrics: {
    firstWordLatencyMs: 1500,
    totalTimeMs: 6000,
    speechDurationMs: null,
    wordsPerMinute: null,
    msPerReferenceWord: 1200,
    pauseCount: null,
    longestPauseMs: null,
    fillerCount: null,
  },
  isNewItem: true,
  ...over,
});

type Route = (body: unknown, init: RequestInit) => unknown | Promise<unknown>;

/** Replaces fetch; each route returns a JSON body (or a Response). Records calls. */
export function mockFetch(routes: Record<string, Route>) {
  const calls: { url: string; body: unknown }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    let body: unknown = init.body;
    if (typeof init.body === "string") body = JSON.parse(init.body);
    calls.push({ url, body });
    const key = Object.keys(routes).find((k) => (k.endsWith("*") ? url.startsWith(k.slice(0, -1)) : url === k));
    if (!key) return new Response(JSON.stringify({ error: `no route ${url}` }), { status: 500 });
    const out = await routes[key](body, init);
    return out instanceof Response ? out : Response.json(out);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A recorder like useRecorder's, without a microphone. `speechEnd()` plays the end-of-speech detector. */
export function fakeRecorder(blobSize = 5000) {
  let started = 0;
  let opts: StartOptions | undefined;
  return {
    start: vi.fn(async (o?: StartOptions) => {
      opts = o;
      return (started = performance.now());
    }),
    stop: vi.fn(async () => ({ blob: new Blob([new Uint8Array(blobSize)], { type: "audio/webm" }), mimeType: "audio/webm", startedAt: started, durationMs: 1000 })),
    cancel: vi.fn(),
    release: vi.fn(),
    ensureStream: vi.fn(async () => ({}) as MediaStream),
    recording: false,
    level: 0,
    error: null,
    setError: vi.fn(),
    /** Options of the latest start() (the repeat passes onSpeechEnd, the answer does not). */
    get lastStartOptions() {
      return opts;
    },
    speechEnd(event: SpeechEndEvent = "speech_end") {
      opts?.onSpeechEnd?.(event);
    },
  };
}

/** speechSynthesis that never finishes by itself: `finishAll()` ends what is being spoken. */
export function installFakeSpeech() {
  const spoken: { text: string; onend: (() => void) | null; onerror: (() => void) | null }[] = [];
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
    cancel: () => spoken.splice(0).forEach((u) => u.onerror?.()), // browsers end a cancelled utterance with an error
  });
  return {
    spoken,
    finishAll: () => spoken.splice(0).forEach((u) => u.onend?.()),
  };
}

/** Web Audio stand-in that records every tone played. */
export function installFakeAudio() {
  const tones: { type: string; freq: number; at: number }[] = [];
  const param = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const instances: { resume: ReturnType<typeof vi.fn>; silentSamples: number }[] = [];
  class FakeAudioContext {
    silentSamples = 0;
    constructor() {
      instances.push(this);
    }
    state = "running";
    currentTime = 0;
    destination = {};
    resume = vi.fn(async () => {});
    close = vi.fn(async () => {});
    createOscillator() {
      const osc = {
        type: "sine",
        frequency: param(),
        connect: (n: unknown) => n,
        start: (at: number) => tones.push({ type: osc.type, freq: osc.frequency.setValueAtTime.mock.calls[0]?.[0], at }),
        stop: vi.fn(),
      };
      return osc;
    }
    createGain() {
      return { gain: param(), connect: (n: unknown) => n };
    }
    createBuffer() {
      return {};
    }
    createBufferSource() {
      return { buffer: null, connect: vi.fn(), start: () => this.silentSamples++ };
    }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const vibrate = vi.fn();
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
  return { tones, vibrate, instances };
}

/** Minimal MediaRecorder + getUserMedia so the real useRecorder works in jsdom. */
export function installFakeMedia(getUserMedia: () => Promise<unknown>) {
  class FakeMediaRecorder {
    static isTypeSupported = (t: string) => t.startsWith("audio/webm");
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstart: (() => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
      this.state = "recording";
      queueMicrotask(() => this.onstart?.());
    }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob([new Uint8Array(5000)], { type: "audio/webm" }) });
      queueMicrotask(() => this.onstop?.());
    }
  }
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(getUserMedia) } });
}

export const liveStream = () => ({
  getAudioTracks: () => [{ readyState: "live" }],
  getTracks: () => [{ stop: vi.fn() }],
});
