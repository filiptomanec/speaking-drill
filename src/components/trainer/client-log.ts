"use client";

// Audio diagnostics from the device (states and numbers only, never audio or text). Microphone
// and speech behaviour differs per phone and cannot be reproduced in tests, so the events go
// to the server log where they can be read after a failed try.

type Entry = { t: number; e: string; d?: Record<string, unknown> };

let queue: Entry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const entries = queue;
  queue = [];
  if (!entries.length || typeof fetch !== "function") return;
  let standalone = false;
  try {
    standalone = window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    /* not available */
  }
  fetch("/api/client-log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ua: navigator.userAgent.slice(0, 200), standalone, entries }),
    keepalive: true,
  }).catch(() => {});
}

export function logAudio(e: string, d?: Record<string, unknown>) {
  if (typeof window === "undefined" || process.env.NODE_ENV === "test") return;
  queue.push({ t: Math.round(performance.now()), e, d });
  if (queue.length > 100) queue.shift();
  timer ??= setTimeout(flush, 1500);
}
