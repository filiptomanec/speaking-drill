import { NextResponse } from "next/server";
import { errorResponse, requireOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { HANDOFF_TTL_MS, hashHandoffCode, newHandoffCode } from "@/lib/server/handoff";

/** Signed-in owner creates a one-time code to sign in another device. */
export async function POST() {
  try {
    const { user } = await requireOwner();
    const admin = createAdminClient();
    await admin.from("login_handoffs").delete().eq("user_id", user.id);
    const id = crypto.randomUUID();
    const code = newHandoffCode();
    const expiresAt = new Date(Date.now() + HANDOFF_TTL_MS).toISOString();
    const { error } = await admin
      .from("login_handoffs")
      .insert({ id, user_id: user.id, code_hash: hashHandoffCode(code, id), expires_at: expiresAt });
    if (error) throw error;
    return NextResponse.json({ code, expiresAt });
  } catch (err) {
    return errorResponse(err);
  }
}
