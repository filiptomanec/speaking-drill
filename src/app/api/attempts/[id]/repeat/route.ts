import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { REPEAT_PASS_SIMILARITY, repeatSimilarity } from "@/lib/metrics";

/** "Řekni opravenou větu znovu" – checked by transcript match only, no LLM. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/repeat">) {
  try {
    const { id } = await ctx.params;
    const { supabase } = await requireOwner();
    const { text, target } = (await req.json()) as { text: string; target: string };
    if (typeof text !== "string" || typeof target !== "string") throw new HttpError(400, "bad body");
    const similarity = repeatSimilarity(text, target);
    const passed = similarity >= REPEAT_PASS_SIMILARITY;
    await supabase
      .from("attempts")
      .update({ repeat_text: text, repeat_passed: passed, repeat_similarity: Math.round(similarity * 1000) / 1000 })
      .eq("id", id);
    return NextResponse.json({ similarity, passed });
  } catch (err) {
    return errorResponse(err);
  }
}
