"use client";

// Browser speech synthesis (v1). Resolves when playback ends; a timeout guards
// against engines that never fire `onend` (seen on some mobile browsers).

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

/** Call inside a click handler so iOS allows later, programmatic speech. */
export function unlockTts() {
  if (!ttsSupported()) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  window.speechSynthesis.speak(u);
}

export function speak(text: string, rate = 0.95): Promise<{ ok: boolean }> {
  return new Promise((resolve) => {
    if (!ttsSupported()) return resolve({ ok: false });
    cancelCurrent?.();
    // iOS: an open microphone makes speech inaudible and speech mutes the microphone.
    const releasedMic = prepareForPlayback();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-US";
    u.rate = rate;
    let done = false;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const t0 = performance.now();
    const finish = (ok: boolean, how: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(startTimer);
      if (cancelCurrent === cancel) cancelCurrent = null;
      logAudio("tts_end", { how, ms: Math.round(performance.now() - t0) });
      resolve({ ok });
    };
    const cancel = () => finish(false, "cancelled");
    cancelCurrent = cancel;
    const words = text.split(/\s+/).length;
    const timer = setTimeout(() => finish(true, "timeout"), 2500 + words * 520);
    u.onstart = () => logAudio("tts_started", { ms: Math.round(performance.now() - t0) });
    u.onend = () => finish(true, "end");
    u.onerror = (e?: SpeechSynthesisErrorEvent) => finish(false, `error:${e?.error ?? "?"}`);
    logAudio("tts_speak", { words, voice: voice?.name ?? null, releasedMic });
    // After letting the microphone go the output route needs a moment, or the first word is lost.
    if (releasedMic) startTimer = setTimeout(() => window.speechSynthesis.speak(u), 250);
    else window.speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  // Also an utterance that has not started yet (see the delay in speak()).
  cancelCurrent?.();
  if (ttsSupported()) window.speechSynthesis.cancel();
}
