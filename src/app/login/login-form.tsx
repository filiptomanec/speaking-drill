"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (error) {
      setError(
        /restricted|Database error/i.test(error.message)
          ? "Tenhle e-mail nemá přístup."
          : `Kód se nepodařilo odeslat: ${error.message}`,
      );
      return;
    }
    setStep("code");
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) {
      setError("Kód nesedí nebo vypršel.");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  if (step === "email") {
    return (
      <form onSubmit={sendCode} className="flex flex-col gap-4">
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
          disabled={busy}
          className="mt-4 h-14 rounded-full bg-accent text-base font-semibold text-white disabled:opacity-60"
        >
          {busy ? "Posílám…" : "Poslat kód"}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Kód jsme poslali na <b className="text-ink">{email}</b>.
      </p>
      <label className="flex flex-col gap-2">
        <span className="cap">Kód z e-mailu</span>
        <input
          required
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6,10}"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="h-14 border-b border-line-strong bg-transparent font-serif text-3xl tracking-[0.3em] outline-none focus:border-accent"
        />
      </label>
      {error && <p className="text-sm text-bad">{error}</p>}
      <button
        type="submit"
        disabled={busy || code.length < 6}
        className="mt-4 h-14 rounded-full bg-accent text-base font-semibold text-white disabled:opacity-60"
      >
        {busy ? "Ověřuji…" : "Přihlásit"}
      </button>
      <button type="button" onClick={() => setStep("email")} className="min-h-11 text-sm text-muted underline underline-offset-4">
        Změnit e-mail
      </button>
    </form>
  );
}
