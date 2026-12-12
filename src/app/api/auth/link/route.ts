import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { allowedEmails } from "@/lib/server/handoff";

/**
 * Sends the sign-in link. Implicit flow on purpose: the link may be opened in a
 * different browser than the one that asked for it (PKCE would need the verifier there).
 */
export async function POST(req: Request) {
  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  const normalized = (email ?? "").trim().toLowerCase();
  if (!normalized || !allowedEmails().includes(normalized)) {
    return NextResponse.json({ error: "Tenhle e-mail nemá přístup." }, { status: 403 });
  }
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const origin = new URL(req.url).origin;
  const { error } = await supabase.auth.signInWithOtp({
    email: normalized,
    options: { shouldCreateUser: true, emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) {
    const status = error.status === 429 ? 429 : 500;
    const message =
      status === 429 ? "Moc pokusů za sebou. Zkus to za chvíli (Supabase posílá jen pár e-mailů za hodinu)." : error.message;
    return NextResponse.json({ error: message }, { status });
  }
  return NextResponse.json({ ok: true });
}
