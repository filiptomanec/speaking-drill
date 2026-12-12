import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { allowedEmails, HANDOFF_MAX_ATTEMPTS, hashHandoffCode } from "@/lib/server/handoff";

/** Another device exchanges the one-time code for a session (cookies set on this response). */
export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const clean = (code ?? "").replace(/\D/g, "");
  if (clean.length !== 6) return NextResponse.json({ error: "Kód má 6 číslic." }, { status: 400 });

  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("login_handoffs")
    .select("id, user_id, code_hash, attempts")
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const row = rows?.[0];
  if (!row) return NextResponse.json({ error: "Kód nesedí nebo vypršel." }, { status: 400 });

  if (hashHandoffCode(clean, row.id) !== row.code_hash) {
    const attempts = row.attempts + 1;
    await admin
      .from("login_handoffs")
      .update(attempts >= HANDOFF_MAX_ATTEMPTS ? { attempts, used_at: new Date().toISOString() } : { attempts })
      .eq("id", row.id);
    return NextResponse.json({ error: "Kód nesedí nebo vypršel." }, { status: 400 });
  }
  await admin.from("login_handoffs").update({ used_at: new Date().toISOString() }).eq("id", row.id);

  const { data: userData } = await admin.auth.admin.getUserById(row.user_id);
  const email = userData.user?.email?.toLowerCase();
  if (!email || !allowedEmails().includes(email)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkError) return NextResponse.json({ error: linkError.message }, { status: 500 });
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "email", token_hash: link.properties.hashed_token });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
