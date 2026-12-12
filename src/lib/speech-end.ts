// Detects the end of an utterance from the microphone level (0–1, from an RMS meter):
// speech first, then a quiet stretch. Pure, so it can be unit tested with synthetic levels.

export type SpeechEndOptions = {
  /** Level that counts as speech (also at least 3x the quietest level seen). */
  speechLevel: number;
  /** Level below which it counts as quiet (also at least 2x the quietest level seen). */
  silenceLevel: number;
  /** Speech needed before a pause can end the recording. */
  minSpeechMs: number;
  /** Quiet needed after speech. */
  silenceMs: number;
  /** Nothing said for this long → "no_speech". */
  noSpeechMs: number;
};

export const SPEECH_END_DEFAULTS: SpeechEndOptions = {
  speechLevel: 0.12,
  silenceLevel: 0.06,
  minSpeechMs: 300,
  silenceMs: 1200,
  noSpeechMs: 8000,
};

export type SpeechEndEvent = "speech_end" | "no_speech";

export class SpeechEndDetector {
  private opts: SpeechEndOptions;
  private startT: number | null = null;
  private lastT = 0;
  private floor = Infinity;
  private speechMs = 0;
  private lastLoudT = 0;
  private signal = false;
  private fired = false;

  constructor(opts: Partial<SpeechEndOptions> = {}) {
    this.opts = { ...SPEECH_END_DEFAULTS, ...opts };
  }

  /** Feed one level sample taken at time `t` (ms). Returns an event once, then null. */
  push(level: number, t: number): SpeechEndEvent | null {
    if (this.fired) return null;
    if (this.startT === null) {
      this.startT = t;
      this.lastT = t;
      this.lastLoudT = t;
    }
    // A suspended AudioContext feeds exact zeros: without any signal, never decide anything.
    if (level > 0.002) this.signal = true;
    const dt = Math.min(100, Math.max(0, t - this.lastT));
    this.lastT = t;
    this.floor = Math.min(this.floor, level);

    const speech = Math.max(this.opts.speechLevel, this.floor * 3);
    const quiet = Math.max(this.opts.silenceLevel, this.floor * 2);
    if (level >= speech) this.speechMs += dt;
    if (level >= quiet) this.lastLoudT = t;

    if (this.speechMs >= this.opts.minSpeechMs && t - this.lastLoudT >= this.opts.silenceMs) {
      this.fired = true;
      return "speech_end";
    }
    if (this.signal && this.speechMs < this.opts.minSpeechMs && t - this.startT >= this.opts.noSpeechMs) {
      this.fired = true;
      return "no_speech";
    }
    return null;
  }

  get heardSpeech() {
    return this.speechMs >= this.opts.minSpeechMs;
  }
}
