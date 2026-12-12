import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Returns the Supabase client and user for an API route, or throws 401/403.
 * Access is limited to ALLOWED_EMAIL (also enforced by RLS + sign-up trigger).
 */
export async function requireOwner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new HttpError(401, "unauthorized");
  const allowed = (process.env.ALLOWED_EMAIL ?? "").toLowerCase().split(",").map((s) => s.trim());
  if (!user.email || !allowed.includes(user.email.toLowerCase())) {
    throw new HttpError(403, "forbidden");
  }
  return { supabase, user };
}

export function errorResponse(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error(err);
  const message = err instanceof Error ? err.message : "internal error";
  return NextResponse.json({ error: message }, { status: 500 });
}
