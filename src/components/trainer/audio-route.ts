"use client";

// iOS Safari cannot play and capture well at the same time:
// - while a microphone stream is open, other sound is routed to the earpiece at call volume
//   (speech synthesis is practically inaudible), and
// - speech synthesis mutes an open microphone track, which then records silence.
// So on iOS the two are kept apart: the microphone is let go before the page speaks and after
// every recording, and each recording takes a fresh stream.

type AudioSessionLike = { type: string };

function setSessionType(type: "playback" | "play-and-record") {
  try {
    const session = (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession;
    if (session && session.type !== type) session.type = type;
  } catch {
    /* Audio Session API missing (before iOS 16.4) or the type was refused */
  }
}

export function isIOS() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; a Mac has no touch screen.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

/** "busy": a recording is running and the microphone stays; "released": one was open; "none": nothing to do. */
export type MicRelease = "busy" | "released" | "none";

let releaseMic: (() => MicRelease) | null = null;

/** The recorder registers how to let the microphone go. */
export function registerMicRelease(fn: () => MicRelease) {
  releaseMic = fn;
  return () => {
    if (releaseMic === fn) releaseMic = null;
  };
}

/** Before the page speaks. Returns true when a microphone was let go (the route needs a moment). */
export function prepareForPlayback(): boolean {
  if (!isIOS()) return false;
  const result = releaseMic?.() ?? "none";
  // Never pull the session away from a running recording.
  if (result !== "busy") setSessionType("playback");
  return result === "released";
}

/** Before getUserMedia. */
export function prepareForCapture() {
  if (isIOS()) setSessionType("play-and-record");
}

/** After the microphone was let go: back to the loudspeaker at normal volume. */
export function captureEnded() {
  if (isIOS()) setSessionType("playback");
}
