import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Daily Vercel cron: touches the database so the free Supabase project is not paused.
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("heartbeat")
    .update({ last_ping: new Date().toISOString() })
    .eq("id", 1);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
