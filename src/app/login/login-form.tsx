"use client";

import { useState } from "react";

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
}

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"link" | "code" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy("link");
    setError(null);
    try {
      await post("/api/auth/link", { email });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function redeem(e: React.FormEvent) {
    e.preventDefault();
    setBusy("code");
    setCodeError(null);
    try {
      await post("/api/auth/handoff/redeem", { code });
      window.location.replace("/");
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : String(err));
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-10">
      {sent ? (
        <div className="mt-2">
          <p className="text-sm leading-relaxed">
            Odkaz je na cestě na <b>{email}</b>. Otevři ho a jsi přihlášený.
          </p>
          <button type="button" onClick={() => setSent(false)} className="mt-3 min-h-11 text-sm text-muted underline underline-offset-4">
            Poslat znovu
          </button>
        </div>
      ) : (
        <form onSubmit={sendLink} className="mt-2 flex flex-col gap-4">
          <p className="text-sm text-muted">Pošleme ti přihlašovací odkaz na e-mail.</p>
          <label className="flex flex-col gap-2">
            <span className="cap">E-mail</span>
            <input
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 border-b border-line-strong bg-transparent text-lg outline-none focus:border-accent"
            />
          </label>
          {error && <p className="text-sm text-bad">{error}</p>}
          <button
            type="submit"
            disabled={busy !== null}
            className="mt-2 h-14 rounded-full bg-accent text-base font-semibold text-white disabled:opacity-60"
          >
            {busy === "link" ? "Posílám…" : "Poslat odkaz"}
          </button>
        </form>
      )}

      <form onSubmit={redeem} className="flex flex-col gap-3 border-t border-line pt-6">
        <p className="cap">Aplikace na ploše iPhonu</p>
        <p className="text-sm leading-relaxed text-muted">
          Odkaz z e-mailu se otevře v Safari, které má jiné přihlášení než aplikace na ploše. Přihlas se tedy v Safari,
          otevři tam <b className="text-ink">Statistiky → Přihlásit další zařízení</b> a kód zadej sem.
        </p>
        <label className="sr-only" htmlFor="handoff">
          Kód z prohlížeče
        </label>
        <input
          id="handoff"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          className="h-14 border-b border-line-strong bg-transparent font-serif text-3xl tracking-[0.3em] outline-none focus:border-accent"
        />
        {codeError && <p className="text-sm text-bad">{codeError}</p>}
        <button
          type="submit"
          disabled={busy !== null || code.length !== 6}
          className="h-12 rounded-full border border-ink text-base font-semibold disabled:border-line-strong disabled:text-faint"
        >
          {busy === "code" ? "Ověřuji…" : "Přihlásit kódem"}
        </button>
      </form>
    </div>
  );
}
