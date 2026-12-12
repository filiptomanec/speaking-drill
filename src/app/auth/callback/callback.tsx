"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";

/** Landing page of the e-mail link: tokens arrive in the URL hash (implicit flow). */
export function Callback() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    const supabase = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { detectSessionInUrl: false },
    });
    (async () => {
      if (!access_token || !refresh_token) {
        setError(params.get("error_description")?.replace(/\+/g, " ") ?? "Odkaz je neplatný nebo vypršel.");
        return;
      }
      const { error } = await supabase.auth.setSession({ access_token, refresh_token });
      if (error) {
        setError(error.message);
        return;
      }
      window.history.replaceState(null, "", "/auth/callback");
      window.location.replace("/");
    })();
  }, []);

  if (!error) return <p className="font-serif text-2xl">Přihlašuji…</p>;
  return (
    <div>
      <p className="font-serif text-2xl">Přihlášení se nepovedlo</p>
      <p className="mt-2 text-sm text-bad">{error}</p>
      <Link href="/login" className="mt-6 inline-block text-sm font-semibold text-accent underline underline-offset-4">
        Zkusit znovu
      </Link>
    </div>
  );
}
