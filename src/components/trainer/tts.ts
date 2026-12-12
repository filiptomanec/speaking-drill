"use client";

// Reading aloud: generated speech from the server, with the browser's speech synthesis as the
// fallback. Resolves when playback ends; a timeout guards against engines that never report it.

import { prepareForPlayback } from "./audio-route";
import { logAudio } from "./client-log";

let cachedVoice: SpeechSynthesisVoice | null | undefined;
/** Ends the utterance that is waiting or playing (its promise resolves at once). */
let cancelCurrent: (() => void) | null = null;

function pickVoice(): SpeechSynthesisVoice | null {
  if (cachedVoice !== undefined) return cachedVoice;
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const prefs = [
    (v: SpeechSynthesisVoice) => v.lang === "en-US" && /Samantha|Google US English|Ava|Allison|Aria|Jenny/i.test(v.name),
    (v: SpeechSynthesisVoice) => v.lang === "en-GB" && /Daniel|Google UK English|Serena|Libby|Sonia/i.test(v.name),
    (v: SpeechSynthesisVoice) => v.lang === "en-US",
    (v: SpeechSynthesisVoice) => v.lang.startsWith("en"),
  ];
  for (const p of prefs) {
    const v = voices.find(p);
    if (v) return (cachedVoice = v);
  }
  if (voices.length) cachedVoice = null;
  return null;
}

export function ttsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** One <audio> for all generated speech: iOS lets it play later once a tap has started it. */
let audioEl: HTMLAudioElement | null = null;
/** Generated speech kept for this page (text → object URL), so "play again" costs nothing. */
const voiceCache = new Map<string, string>();
// The server voice needs a real browser; unit tests run the browser-synthesis path.
const SERVER_VOICE = process.env.NODE_ENV !== "test";
// 44-byte WAV header with no samples: starts the element inside the tap without a sound.
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

function audioElement(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  audioEl ??= new Audio();
  return audioEl;
}

/** Call inside a click handler so iOS allows later, programmatic speech. */
export function unlockTts() {
  if (SERVER_VOICE) {
    const el = audioElement();
    if (el) {
      el.src = SILENT_WAV;
      el.play().catch(() => {});
    }
  }
  if (!ttsSupported()) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  window.speechSynthesis.speak(u);
}

/** Requests still on their way (text → promise), so a preload and the playback share one. */
const pendingVoice = new Map<string, Promise<string | null>>();

/** Generated speech for a text (null when the server cannot provide it). */
function fetchVoice(text: string): Promise<string | null> {
  const cached = voiceCache.get(text);
  if (cached) return Promise.resolve(cached);
  let p = pendingVoice.get(text);
  if (!p) {
    p = loadVoice(text).finally(() => pendingVoice.delete(text));
    pendingVoice.set(text, p);
  }
  return p;
}

/**
 * Starts generating the speech for a text that will be read soon (a voice takes 2–3 s to make),
 * so the reading starts at once. Only fills the cache; plays nothing.
 */
export function preloadSpeech(text: string) {
  if (!SERVER_VOICE || !text.trim() || typeof fetch === "undefined") return;
  void fetchVoice(text);
}

async function loadVoice(text: string): Promise<string | null> {
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size < 40) return null;
    const url = URL.createObjectURL(blob);
    if (voiceCache.size >= 40) {
      const oldest = voiceCache.keys().next().value as string;
      URL.revokeObjectURL(voiceCache.get(oldest)!);
      voiceCache.delete(oldest);
    }
    voiceCache.set(text, url);
    return url;
  } catch {
    return null;
  }
}

/**
 * Reads a text aloud and resolves when it ends. The voice comes from the server (natural, and
 * audible on an iPhone in silent mode); the browser's own synthesis is the fallback. A timeout
 * guards against playback that never reports its end.
 */
export function speak(text: string, rate = 0.95, opts: { onStart?: () => void } = {}): Promise<{ ok: boolean }> {
  return new Promise((resolve) => {
    const el = SERVER_VOICE ? audioElement() : null;
    if (!el && !ttsSupported()) return resolve({ ok: false });
    cancelCurrent?.();
    // iOS: an open microphone makes speech inaudible and speech mutes the microphone.
    const releasedMic = prepareForPlayback();
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const t0 = performance.now();
    const words = text.split(/\s+/).length;
    const finish = (ok: boolean, how: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(startTimer);
      if (el) {
        el.onended = null;
        el.onerror = null;
        el.pause();
      }
      if (cancelCurrent === cancel) cancelCurrent = null;
      started();
      logAudio("tts_end", { how, ms: Math.round(performance.now() - t0) });
      resolve({ ok });
    };
    // Tells the caller that the voice is heard now (until then it is loading).
    let didStart = false;
    const started = () => {
      if (didStart) return;
      didStart = true;
      opts.onStart?.();
    };
    const cancel = () => finish(false, "cancelled");
    cancelCurrent = cancel;
    const guard = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(true, "timeout"), 2500 + words * 520);
    };
    // After letting the microphone go the output route needs a moment, or the first word is lost.
    const routeReady = () => new Promise<void>((r) => (startTimer = setTimeout(r, Math.max(0, (releasedMic ? 250 : 0) - (performance.now() - t0)))));

    const speakWithBrowser = () => {
      if (!ttsSupported()) return finish(false, "unsupported");
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-US";
      u.rate = rate;
      u.onstart = () => logAudio("tts_started", { ms: Math.round(performance.now() - t0) });
      u.onend = () => finish(true, "end");
      u.onerror = (e?: SpeechSynthesisErrorEvent) => finish(false, `error:${e?.error ?? "?"}`);
      logAudio("tts_speak", { words, voice: voice?.name ?? null, releasedMic, engine: "browser" });
      guard();
      if (releasedMic)
        void routeReady().then(() => {
          if (done) return;
          window.speechSynthesis.speak(u);
          started();
        });
      else {
        window.speechSynthesis.speak(u);
        started();
      }
    };

    if (!el) return speakWithBrowser();
    guard(); // also covers a server that never answers
    void (async () => {
      const url = await fetchVoice(text);
      if (done) return;
      if (!url) return speakWithBrowser();
      await routeReady();
      if (done) return;
      el.onended = () => finish(true, "end");
      el.onerror = () => {
        el.onended = null;
        el.onerror = null;
        speakWithBrowser();
      };
      el.src = url;
      el.playbackRate = rate;
      logAudio("tts_speak", { words, releasedMic, engine: "server", loadMs: Math.round(performance.now() - t0) });
      guard();
      try {
        await el.play();
        started();
        logAudio("tts_started", { ms: Math.round(performance.now() - t0) });
      } catch (e) {
        if (done) return;
        logAudio("tts_play_rejected", { name: e instanceof Error ? e.name : "?" });
        el.onended = null;
        el.onerror = null;
        speakWithBrowser();
      }
    })();
  });
}

export function stopSpeaking() {
  // Also speech that is still loading or has not started yet.
  cancelCurrent?.();
  if (ttsSupported()) window.speechSynthesis.cancel();
}
