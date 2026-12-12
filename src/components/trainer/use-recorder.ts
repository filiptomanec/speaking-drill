"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SpeechEndDetector, type SpeechEndEvent } from "@/lib/speech-end";
import { captureEnded, isIOS, type MicRelease, prepareForCapture, registerMicRelease } from "./audio-route";
import { logAudio } from "./client-log";
import { audioContext } from "./sounds";

function pickMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

export type Recording = { blob: Blob; mimeType: string; startedAt: number; durationMs: number };

export type StartOptions = {
  /** Called once when the speaker stops after saying something, or says nothing at all. */
  onSpeechEnd?: (event: SpeechEndEvent) => void;
};

/** A stream whose track is muted or ended records silence. */
function usable(stream: MediaStream) {
  return stream.getAudioTracks().some((t) => t.readyState === "live" && !t.muted);
}

/**
 * Records clips with MediaRecorder. `startedAt` is a performance.now() timestamp.
 * The microphone stream is kept for the whole session, except on iOS: there it is let go
 * after every recording and before the page speaks (see audio-route.ts).
 */
export function useRecorder() {
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const analyserRef = useRef<{ src: MediaStreamAudioSourceNode; analyser: AnalyserNode; raf: number } | null>(null);
  const peakRef = useRef(0);

  /** Lets the microphone go, unless a recording is running. */
  const releaseStream = useCallback((): MicRelease => {
    if (recRef.current && recRef.current.state !== "inactive") return "busy";
    const stream = streamRef.current;
    if (!stream) return "none";
    stream.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    captureEnded();
    logAudio("mic_release");
    return "released";
  }, []);

  useEffect(() => registerMicRelease(releaseStream), [releaseStream]);

  const ensureStream = useCallback(async () => {
    const existing = streamRef.current;
    if (existing && usable(existing)) return existing;
    if (existing) {
      // Muted (iOS does that when speech synthesis plays) or ended: start over.
      logAudio("mic_stale", { tracks: existing.getAudioTracks().map((t) => `${t.readyState}${t.muted ? "+muted" : ""}`) });
      existing.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Tento prohlížeč nepodporuje nahrávání zvuku.");
    }
    prepareForCapture();
    const t0 = performance.now();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const track = stream.getAudioTracks()[0];
    if (track) {
      track.onmute = () => logAudio("track_mute");
      track.onunmute = () => logAudio("track_unmute");
      track.onended = () => logAudio("track_ended");
    }
    logAudio("mic_acquire", { ms: Math.round(performance.now() - t0), muted: track?.muted ?? null, ios: isIOS() });
    streamRef.current = stream;
    return stream;
  }, []);

  // Level meter on the shared AudioContext (unlocked in the start click, so it runs on iOS too).
  // It also drives the optional end-of-speech detection.
  const startMeter = useCallback((stream: MediaStream, opts?: StartOptions) => {
    try {
      const ctx = audioContext();
      if (!ctx) return;
      // iOS also has "interrupted" (after a route change): anything but running needs a resume.
      if (ctx.state !== "running") ctx.resume().catch(() => {});
      peakRef.current = 0;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const detector = opts?.onSpeechEnd ? new SpeechEndDetector() : null;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        const level = Math.min(1, Math.sqrt(sum / data.length) * 4);
        setLevel(level);
        if (level > peakRef.current) peakRef.current = level;
        const event = detector?.push(level, performance.now());
        if (event) {
          logAudio("speech_end", { reason: detector?.reason, peak: round3(detector?.peakLevel), floor: round3(detector?.noiseFloor) });
          opts?.onSpeechEnd?.(event);
        }
        if (analyserRef.current) analyserRef.current.raf = requestAnimationFrame(tick);
      };
      analyserRef.current = { src, analyser, raf: requestAnimationFrame(tick) };
    } catch {
      // Level meter is optional.
    }
  }, []);

  const stopMeter = useCallback(() => {
    const a = analyserRef.current;
    if (!a) return;
    analyserRef.current = null;
    cancelAnimationFrame(a.raf);
    try {
      a.src.disconnect();
    } catch {
      /* already gone */
    }
    setLevel(0);
  }, []);

  const start = useCallback(async (opts?: StartOptions): Promise<number> => {
    setError(null);
    const stream = await ensureStream();
    const mimeType = pickMimeType();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    const started = new Promise<number>((resolve) => {
      rec.onstart = () => {
        startedAtRef.current = performance.now();
        resolve(startedAtRef.current);
      };
    });
    rec.start();
    recRef.current = rec;
    setRecording(true);
    startMeter(stream, opts);
    logAudio("rec_start", { mimeType: rec.mimeType || mimeType, ctx: audioContext()?.state ?? null, autoEnd: !!opts?.onSpeechEnd });
    return started;
  }, [ensureStream, startMeter]);

  const stop = useCallback(async (): Promise<Recording | null> => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") return null;
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.stop();
    await stopped;
    stopMeter();
    setRecording(false);
    recRef.current = null;
    const type = rec.mimeType || chunksRef.current[0]?.type || "audio/webm";
    const blob = new Blob(chunksRef.current, { type });
    const durationMs = performance.now() - startedAtRef.current;
    const track = streamRef.current?.getAudioTracks()[0];
    logAudio("rec_stop", {
      ms: Math.round(durationMs),
      bytes: blob.size,
      peak: round3(peakRef.current),
      muted: track?.muted ?? null,
      ctx: audioContext()?.state ?? null,
    });
    if (isIOS()) releaseStream();
    return { blob, mimeType: type, startedAt: startedAtRef.current, durationMs };
  }, [stopMeter, releaseStream]);

  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
    recRef.current = null;
    stopMeter();
    setRecording(false);
    if (isIOS()) releaseStream();
  }, [stopMeter, releaseStream]);

  const release = useCallback(() => {
    cancel();
    releaseStream();
  }, [cancel, releaseStream]);

  useEffect(() => release, [release]);

  return { start, stop, cancel, release, ensureStream, recording, level, error, setError };
}

function round3(n: number | undefined) {
  return n === undefined || !Number.isFinite(n) ? null : Math.round(n * 1000) / 1000;
}
