import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { recomputeProgress } from "@/lib/server/db";

/** "Tohle jsem neřekl" – transcription error, drop the attempt from all stats. */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/exclude">) {
  try {
    const { id } = await ctx.params;
    const { supabase, user } = await requireOwner();
    const { data: a, error } = await supabase
      .from("attempts")
      .update({ excluded: true, excluded_reason: "transcription_error" })
      .eq("id", id)
      .select("item_id")
      .single();
    if (error || !a) throw new HttpError(404, "attempt not found");
    await recomputeProgress(supabase, user.id, a.item_id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
