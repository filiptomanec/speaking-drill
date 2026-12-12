"use client";

import { useEffect, useState } from "react";

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "dev";
const BUILT = process.env.NEXT_PUBLIC_APP_BUILT ?? "";

/**
 * Shows which build this page runs. An installed web app keeps an old page open for days,
 * so it also asks the server (on load and whenever the app comes back to the front) and
 * offers a reload when a newer build is out.
 */
export function AppVersion() {
  const [latest, setLatest] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as { version?: string };
        if (!cancelled && typeof json.version === "string") setLatest(json.version);
      } catch {
        /* offline: keep what is shown */
      }
    };
    void check();
    document.addEventListener("visibilitychange", check);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const outdated = latest !== null && latest !== VERSION;
  return (
    <p className="mt-auto pt-10 text-xs text-muted">
      Verze {VERSION}
      {BUILT ? ` · ${BUILT}` : ""}
      {outdated ? (
        <>
          {" · "}
          <button type="button" onClick={() => window.location.reload()} className="font-semibold text-ink underline underline-offset-4">
            Je tu novější verze, načíst
          </button>
        </>
      ) : null}
    </p>
  );
}
