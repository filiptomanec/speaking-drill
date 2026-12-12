"use client";

import { useCallback, useEffect, useRef, useState } from "react";

function pickMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

export type Recording = { blob: Blob; mimeType: string; startedAt: number; durationMs: number };

/**
 * Keeps one microphone stream for the whole session (fewer permission prompts on iOS)
 * and records clips with MediaRecorder. `startedAt` is a performance.now() timestamp.
 */
export function useRecorder() {
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const analyserRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode; raf: number } | null>(null);

  const ensureStream = useCallback(async () => {
    if (streamRef.current && streamRef.current.getAudioTracks().some((t) => t.readyState === "live")) {
      return streamRef.current;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Tento prohlížeč nepodporuje nahrávání zvuku.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    streamRef.current = stream;
    return stream;
  }, []);

  const startMeter = useCallback((stream: MediaStream) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        setLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
        analyserRef.current!.raf = requestAnimationFrame(tick);
      };
      analyserRef.current = { ctx, analyser, raf: requestAnimationFrame(tick) };
    } catch {
      // Level meter is optional.
    }
  }, []);

  const stopMeter = useCallback(() => {
    const a = analyserRef.current;
    if (!a) return;
    cancelAnimationFrame(a.raf);
    a.ctx.close().catch(() => {});
    analyserRef.current = null;
    setLevel(0);
  }, []);

  const start = useCallback(async (): Promise<number> => {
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
    startMeter(stream);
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
    return { blob, mimeType: type, startedAt: startedAtRef.current, durationMs: performance.now() - startedAtRef.current };
  }, [stopMeter]);

  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
    recRef.current = null;
    stopMeter();
    setRecording(false);
  }, [stopMeter]);

  const release = useCallback(() => {
    cancel();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, [cancel]);

  useEffect(() => release, [release]);

  return { start, stop, cancel, release, ensureStream, recording, level, error, setError };
}
