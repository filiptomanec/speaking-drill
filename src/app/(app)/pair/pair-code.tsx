"use client";

import { useState } from "react";

export function PairCode() {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/handoff", { method: "POST" });
      const json = (await res.json()) as { code?: string; error?: string };
      if (!res.ok || !json.code) throw new Error(json.error ?? `Chyba ${res.status}`);
      setCode(json.code);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-8">
      {code && (
        <p className="mb-6 font-serif text-[56px] leading-none tracking-[0.2em]" aria-live="polite">
          {code}
        </p>
      )}
      {error && <p className="mb-4 text-sm text-bad">{error}</p>}
      <button
        type="button"
        onClick={create}
        disabled={busy}
        className="h-14 rounded-full bg-accent px-8 text-base font-semibold text-white disabled:opacity-60"
      >
        {busy ? "Vytvářím…" : code ? "Nový kód" : "Vytvořit kód"}
      </button>
    </div>
  );
}
