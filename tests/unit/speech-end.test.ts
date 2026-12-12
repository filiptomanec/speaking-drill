import { describe, expect, it } from "vitest";
import { SpeechEndDetector } from "@/lib/speech-end";

/** Feeds one level every 16 ms (one animation frame) for `ms` and returns the first event. */
function feed(d: SpeechEndDetector, level: number, ms: number, t0: number) {
  for (let t = t0; t < t0 + ms; t += 16) {
    const e = d.push(level, t);
    if (e) return { event: e, at: t };
  }
  return { event: null, at: t0 + ms };
}

describe("SpeechEndDetector", () => {
  it("ends after speech followed by about 1.2 s of quiet", () => {
    const d = new SpeechEndDetector();
    expect(feed(d, 0.02, 1000, 0).event).toBeNull(); // room noise before speaking
    expect(feed(d, 0.5, 1500, 1000).event).toBeNull(); // speaking
    const end = feed(d, 0.02, 3000, 2500);
    expect(end.event).toBe("speech_end");
    expect(end.at - 2500).toBeGreaterThanOrEqual(1200);
    expect(end.at - 2500).toBeLessThan(1300);
    expect(d.push(0.02, 9999)).toBeNull(); // fires once
  });

  it("a short pause between words does not end it", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.5, 1400, 0);
    expect(feed(d, 0.02, 700, 1400).event).toBeNull();
    expect(feed(d, 0.5, 800, 2100).event).toBeNull();
    expect(feed(d, 0.02, 1300, 2900).event).toBe("speech_end");
  });

  it("a click or a cough is not speech", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.02, 1000, 0);
    feed(d, 0.6, 120, 1000); // 120 ms burst
    expect(feed(d, 0.02, 3000, 1120).event).toBeNull();
    expect(d.heardSpeech).toBe(false);
  });

  it("the start cue leaking into the microphone is not speech", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.7, 450, 0); // loud beep right after the recording starts
    // Reading the sentence for 2.5 s must not end the recording.
    expect(feed(d, 0.01, 2500, 450).event).toBeNull();
    expect(d.heardSpeech).toBe(false);
    expect(feed(d, 0.3, 2000, 2950).event).toBeNull();
    const end = feed(d, 0.01, 2000, 4950);
    expect(end.event).toBe("speech_end");
    expect(end.at - 4950).toBeGreaterThanOrEqual(1150); // 1.2 s after the last loud frame
    expect(end.at - 4950).toBeLessThan(1300);
  });

  it("hears a quiet speaker (a phone held away, no gain control)", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.004, 1500, 0);
    expect(feed(d, 0.06, 3000, 1500).event).toBeNull(); // far below the old fixed bar of 0.12
    expect(d.heardSpeech).toBe(true);
    const end = feed(d, 0.004, 2000, 4500);
    expect(end.event).toBe("speech_end");
    expect(end.at - 4500).toBeLessThan(1300);
  });

  it("never says nobody spoke: without recognised speech it ends and leaves it to the transcript", () => {
    const d = new SpeechEndDetector();
    const r = feed(d, 0.02, 12_000, 0);
    expect(r.event).toBe("speech_end");
    expect(r.at).toBeGreaterThanOrEqual(10_000);
    expect(d.heardSpeech).toBe(false);
  });

  it("a dead meter (suspended AudioContext feeds zeros) ends late and leaves it to the transcript", () => {
    const d = new SpeechEndDetector();
    const r = feed(d, 0, 40_000, 0);
    expect(r.event).toBe("speech_end");
    expect(r.at).toBeGreaterThanOrEqual(15_000);
    expect(d.reason).toBe("dead_signal");
  });

  it("says why it ended", () => {
    const d = new SpeechEndDetector();
    expect(d.reason).toBeNull();
    feed(d, 0.01, 1000, 0);
    feed(d, 0.4, 1500, 1000);
    feed(d, 0.01, 2000, 2500);
    expect(d.reason).toBe("silence");
    expect(d.peakLevel).toBe(0.4);
    expect(d.noiseFloor).toBe(0.01);
  });

  it("empty first frames do not hide the room noise", () => {
    const d = new SpeechEndDetector();
    feed(d, 0, 100, 0); // analyser not filled yet
    feed(d, 0.1, 1500, 100); // fan noise
    expect(d.heardSpeech).toBe(false);
  });

  it("adapts to a noisy room: noise is neither speech nor silence", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.1, 1000, 0); // fan noise above the default speech level
    expect(d.heardSpeech).toBe(false);
    feed(d, 0.6, 1000, 1000);
    expect(feed(d, 0.1, 1400, 2000).event).toBe("speech_end");
  });

  it("stops on its own when the noise never drops after speech", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.01, 1000, 0);
    feed(d, 0.5, 2000, 1000);
    const r = feed(d, 0.2, 40_000, 3000); // music in the background, never quiet
    expect(r.event).toBe("speech_end");
    expect(r.at).toBeGreaterThanOrEqual(25_000);
    expect(r.at).toBeLessThan(25_100);
  });
});
