"use client";

// Short cues generated with Web Audio (no files). One AudioContext for the whole page: it is
// unlocked in the "Začít" click (iOS only lets a context make sound after a user gesture) and
// the recorder's level meter reuses it.

import { getSettings } from "./settings";

export type Cue = "start" | "stop" | "pass" | "passSlow" | "fail" | "repeatOk" | "done";

type Note = { f: number; at: number; d: number; type?: OscillatorType; gain?: number; slideTo?: number };

const CUES: Record<Cue, { notes: Note[]; vibrate?: number | number[] }> = {
  // "Speak now": one clear high beep.
  start: { notes: [{ f: 880, at: 0, d: 0.12, gain: 0.22 }], vibrate: 15 },
  // Recording stopped: a quiet click.
  stop: { notes: [{ f: 1500, slideTo: 500, at: 0, d: 0.05, type: "triangle", gain: 0.1 }] },
  // Splněno: bright rising fifth.
  pass: { notes: [{ f: 659.25, at: 0, d: 0.12 }, { f: 987.77, at: 0.11, d: 0.22 }], vibrate: 30 },
  // Splněno, ale pomalu: the same note twice, flat.
  passSlow: { notes: [{ f: 659.25, at: 0, d: 0.12 }, { f: 659.25, at: 0.17, d: 0.18 }], vibrate: [30, 70, 30] },
  // Nesplněno: soft falling fourth.
  fail: {
    notes: [
      { f: 392, at: 0, d: 0.15, type: "triangle", gain: 0.24 },
      { f: 293.66, at: 0.14, d: 0.26, type: "triangle", gain: 0.24 },
    ],
    vibrate: [70, 60, 70],
  },
  // Repeat matched: a short high blip.
  repeatOk: { notes: [{ f: 1318.5, at: 0, d: 0.09, gain: 0.16 }], vibrate: 15 },
  // The session is over (summary): C5, E5, G5 rising.
  done: {
    notes: [
      { f: 523.25, at: 0, d: 0.14 },
      { f: 659.25, at: 0.12, d: 0.14 },
      { f: 783.99, at: 0.24, d: 0.3 },
    ],
    vibrate: 30,
  },
};

/** Length of a cue in ms (what a caller waits for before the next sound). */
export function cueMs(cue: Cue) {
  return Math.round(Math.max(...CUES[cue].notes.map((n) => n.at + n.d)) * 1000);
}

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!ctx || ctx.state === "closed" || !(ctx instanceof Ctx)) {
    try {
      ctx = new Ctx();
    } catch {
      return null;
    }
  }
  return ctx;
}

/** Call inside a click handler: resumes the shared context and plays one silent sample. */
export function unlockAudio() {
  const c = audioContext();
  if (!c) return;
  c.resume?.().catch(() => {});
  try {
    const buffer = c.createBuffer(1, 1, 22050);
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    src.start(0);
  } catch {
    /* nothing to unlock */
  }
}

/**
 * Plays a cue unless sounds are off. Returns how long it lasts in ms (0 when nothing played),
 * so a caller can wait for it or leave its length out of a timing.
 */
export function playCue(cue: Cue): number {
  if (!getSettings().sounds) return 0;
  const def = CUES[cue];
  if (def.vibrate) {
    try {
      navigator.vibrate?.(def.vibrate);
    } catch {
      /* not supported (iOS) */
    }
  }
  const c = audioContext();
  if (!c) return 0;
  if (c.state === "suspended") c.resume?.().catch(() => {});
  try {
    const t0 = c.currentTime + 0.01;
    for (const n of def.notes) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = n.type ?? "sine";
      const t = t0 + n.at;
      osc.frequency.setValueAtTime(n.f, t);
      if (n.slideTo) osc.frequency.exponentialRampToValueAtTime(n.slideTo, t + n.d);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(n.gain ?? 0.2, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.d);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + n.d + 0.02);
    }
  } catch {
    return 0;
  }
  return cueMs(cue);
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
