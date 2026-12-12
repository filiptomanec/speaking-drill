"use client";

// Browser speech synthesis (v1). Resolves when playback ends; a timeout guards
// against engines that never fire `onend` (seen on some mobile browsers).

let cachedVoice: SpeechSynthesisVoice | null | undefined;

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
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-US";
    u.rate = rate;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok });
    };
    const words = text.split(/\s+/).length;
    const timer = setTimeout(() => finish(true), 2500 + words * 520);
    u.onend = () => finish(true);
    u.onerror = () => finish(false);
    window.speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  if (ttsSupported()) window.speechSynthesis.cancel();
}
