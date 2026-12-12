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
    expect(feed(d, 0.02, 500, 0).event).toBeNull(); // room noise before speaking
    expect(feed(d, 0.5, 1500, 500).event).toBeNull(); // speaking
    const end = feed(d, 0.02, 3000, 2000);
    expect(end.event).toBe("speech_end");
    expect(end.at - 2000).toBeGreaterThanOrEqual(1200);
    expect(end.at - 2000).toBeLessThan(1300);
    expect(d.push(0.02, 9999)).toBeNull(); // fires once
  });

  it("a short pause between words does not end it", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.5, 800, 0);
    expect(feed(d, 0.02, 700, 800).event).toBeNull();
    expect(feed(d, 0.5, 800, 1500).event).toBeNull();
    expect(feed(d, 0.02, 1300, 2300).event).toBe("speech_end");
  });

  it("a click or a cough is not speech", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.02, 300, 0);
    feed(d, 0.6, 120, 300); // 120 ms burst (e.g. the start beep leaking in)
    expect(feed(d, 0.02, 3000, 420).event).toBeNull();
  });

  it("says no_speech after 8 s of nothing", () => {
    const d = new SpeechEndDetector();
    const r = feed(d, 0.02, 9000, 0);
    expect(r.event).toBe("no_speech");
    expect(r.at).toBeGreaterThanOrEqual(8000);
  });

  it("never decides on a dead signal (suspended AudioContext feeds zeros)", () => {
    const d = new SpeechEndDetector();
    expect(feed(d, 0, 20_000, 0).event).toBeNull();
  });

  it("adapts to a noisy room: noise is neither speech nor silence", () => {
    const d = new SpeechEndDetector();
    feed(d, 0.1, 1000, 0); // fan noise above the default speech level
    expect(d.heardSpeech).toBe(false);
    feed(d, 0.6, 1000, 1000);
    expect(feed(d, 0.1, 1400, 2000).event).toBe("speech_end");
  });
});
