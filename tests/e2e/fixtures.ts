import { test as base } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Where the fake microphone comes from:
 * - "chromium" (default on Linux/CI): Chromium's own fake capture device playing the WAV
 *   (--use-file-for-fake-audio-capture, set in playwright.config.ts);
 * - "page" (default on macOS): getUserMedia is replaced in the page by a WebAudio stream of the
 *   same WAV. On macOS Chromium asks the OS for microphone access even for the fake device and
 *   getUserMedia never settles in an automated run, so the flags alone can't be used there.
 */
export const FAKE_MIC = process.env.E2E_FAKE_MIC ?? (process.platform === "darwin" ? "page" : "chromium");

const wavBase64 = readFileSync(path.join(__dirname, "../fixtures/answer.wav")).toString("base64");

/**
 * Replaces getUserMedia with a WebAudio stream of the WAV. Default: the WAV loops.
 * `perRecording`: the WAV plays once each time a MediaRecorder starts, then silence – like a
 * person who says one sentence and stops (used to test the end-of-speech detection).
 */
function pageMic({ b64, perRecording }: { b64: string; perRecording: boolean }) {
  const original = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (!original) return;
  navigator.mediaDevices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (!constraints?.audio) return original(constraints);
    const ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const buffer = await ctx.decodeAudioData(bytes.buffer);
    const dest = ctx.createMediaStreamDestination();
    const play = (loop: boolean) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      source.connect(dest);
      source.start();
    };
    if (perRecording) {
      const start = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function (this: MediaRecorder, ...args: Parameters<MediaRecorder["start"]>) {
        play(false);
        return start.apply(this, args);
      };
    } else {
      play(true);
    }
    return dest.stream;
  };
}

/** Installs the in-page fake microphone (see pageMic) on a page before it loads. */
export async function usePageMic(page: import("@playwright/test").Page, opts: { perRecording?: boolean } = {}) {
  await page.addInitScript(pageMic, { b64: wavBase64, perRecording: !!opts.perRecording });
}

export const test = base.extend<{ fakeMic: void }>({
  fakeMic: [
    async ({ page }, use) => {
      if (FAKE_MIC === "page") await usePageMic(page);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
