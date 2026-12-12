import { afterEach, describe, expect, it, vi } from "vitest";
import { getSettings, resetSettingsCache, updateSettings } from "@/components/trainer/settings";
import { type Cue, cueMs, playCue, unlockAudio } from "@/components/trainer/sounds";
import { installFakeAudio } from "./utils";

afterEach(() => vi.unstubAllGlobals());

const melody = (tones: { freq: number }[]) => tones.map((t) => Math.round(t.freq)).join("-");

describe("sound cues (Web Audio, no files)", () => {
  it("plays each cue as tones and returns its length", () => {
    const audio = installFakeAudio();
    expect(playCue("start")).toBe(cueMs("start"));
    expect(cueMs("start")).toBeLessThanOrEqual(150); // short: it is left out of the latency anyway
    expect(melody(audio.tones)).toBe("880");
    expect(audio.vibrate).toHaveBeenCalledWith(15);
  });

  it("the three verdicts and the repeat confirmation sound different", () => {
    const heard: Record<string, string> = {};
    for (const cue of ["pass", "passSlow", "fail", "repeatOk", "stop"] as Cue[]) {
      const audio = installFakeAudio();
      playCue(cue);
      heard[cue] = melody(audio.tones);
      vi.unstubAllGlobals();
    }
    expect(new Set(Object.values(heard)).size).toBe(5);
    expect(heard.pass).toBe("659-988"); // rising
    expect(heard.passSlow).toBe("659-659"); // flat
    expect(heard.fail).toBe("392-294"); // falling
  });

  it("the end of a session plays a rising chord with a short buzz", () => {
    const audio = installFakeAudio();
    expect(playCue("done")).toBe(cueMs("done"));
    expect(melody(audio.tones)).toBe("523-659-784");
    expect(audio.vibrate).toHaveBeenCalledWith(30);
  });

  it("the switch is kept in the browser and silences everything", () => {
    const audio = installFakeAudio();
    updateSettings({ sounds: false });
    expect(JSON.parse(localStorage.getItem("drill-settings-v1")!)).toEqual({ sounds: false, autoPlayTarget: true, autoRecordRepeat: true, targetVersion: null });
    resetSettingsCache(); // as after a reload
    expect(getSettings().sounds).toBe(false);
    expect(playCue("pass")).toBe(0);
    expect(audio.tones).toEqual([]);
    expect(audio.vibrate).not.toHaveBeenCalled();
  });

  it("without Web Audio nothing breaks", () => {
    expect(playCue("pass")).toBe(0);
    expect(() => unlockAudio()).not.toThrow();
  });

  it("unlocking (in the start tap) resumes the context and plays a silent sample", () => {
    const audio = installFakeAudio();
    unlockAudio();
    expect(audio.instances).toHaveLength(1);
    expect(audio.instances[0].resume).toHaveBeenCalled();
    expect(audio.instances[0].silentSamples).toBe(1);
    // Later cues reuse the same (unlocked) context.
    playCue("start");
    expect(audio.instances).toHaveLength(1);
    expect(audio.tones).toHaveLength(1);
  });
});
