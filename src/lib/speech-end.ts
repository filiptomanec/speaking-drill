// Detects the end of an utterance from the microphone level (0–1, from an RMS meter):
// speech first, then a quiet stretch. Pure, so it can be unit tested with synthetic levels.
//
// It only decides WHEN a recording ends, never whether somebody spoke: microphones differ too
// much in level for that (a phone held at arm's length can stay under any fixed bar). When no
// speech is recognised in time the recording still ends as "speech_end" and the transcript decides.

export type SpeechEndOptions = {
  /** Lowest level that can count as speech. The real bar also follows the noise and the loudest level heard. */
  speechLevel: number;
  /** Lowest level that still counts as sound. The real bar also follows the noise and the loudest level heard. */
  silenceLevel: number;
  /** Speech needed before a pause can end the recording. */
  minSpeechMs: number;
  /** Quiet needed after speech. */
  silenceMs: number;
  /** No speech recognised for this long → the recording ends anyway. */
  noSpeechMs: number;
  /** Start of the recording that is left out: the start cue leaks into the microphone. */
  ignoreMs: number;
  /** Hard stop after speech, for a room whose noise never drops. */
  maxMs: number;
};

export const SPEECH_END_DEFAULTS: SpeechEndOptions = {
  speechLevel: 0.03,
  silenceLevel: 0.015,
  minSpeechMs: 300,
  silenceMs: 1200,
  noSpeechMs: 10_000,
  ignoreMs: 600,
  maxMs: 25_000,
};

/** Speech and quiet bars as a share of the loudest level heard, so a quiet microphone works too. */
const SPEECH_OF_PEAK = 0.3;
const QUIET_OF_PEAK = 0.15;

/** "no_speech" is kept for callers that handle it; this detector no longer emits it. */
export type SpeechEndEvent = "speech_end" | "no_speech";

export class SpeechEndDetector {
  private opts: SpeechEndOptions;
  private startT: number | null = null;
  private lastT = 0;
  private floor = Infinity;
  private peak = 0;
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
    const dt = Math.min(100, Math.max(0, t - this.lastT));
    this.lastT = t;
    // A suspended AudioContext feeds exact zeros: without any signal, never decide anything.
    // Zeros (also the first empty frames) say nothing about the room noise either.
    if (level > 0.002) {
      this.signal = true;
      this.floor = Math.min(this.floor, level);
    }
    const elapsed = t - this.startT;
    if (elapsed < this.opts.ignoreMs) {
      this.lastLoudT = t;
      return null;
    }
    this.peak = Math.max(this.peak, level);

    const floor = Number.isFinite(this.floor) ? this.floor : 0;
    const speech = Math.max(this.opts.speechLevel, floor * 3, this.peak * SPEECH_OF_PEAK);
    const quiet = Math.max(this.opts.silenceLevel, floor * 2, this.peak * QUIET_OF_PEAK);
    if (level >= speech) this.speechMs += dt;
    if (level >= quiet) this.lastLoudT = t;

    const heard = this.speechMs >= this.opts.minSpeechMs;
    const ended =
      (heard && t - this.lastLoudT >= this.opts.silenceMs) ||
      (heard && elapsed >= this.opts.maxMs) ||
      (!heard && this.signal && elapsed >= this.opts.noSpeechMs);
    if (ended) {
      this.fired = true;
      return "speech_end";
    }
    return null;
  }

  get heardSpeech() {
    return this.speechMs >= this.opts.minSpeechMs;
  }
}
