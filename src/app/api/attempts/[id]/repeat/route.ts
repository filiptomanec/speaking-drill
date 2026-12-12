import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { REPEAT_PASS_SIMILARITY, repeatSimilarity } from "@/lib/metrics";

/** "Řekni opravenou větu znovu" – checked by transcript match only, no LLM. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/repeat">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    const { text, target } = (await req.json()) as { text: string; target: string };
    if (typeof text !== "string" || typeof target !== "string") throw new HttpError(400, "bad body");
    const similarity = repeatSimilarity(text, target);
    const passed = similarity >= REPEAT_PASS_SIMILARITY;
    await db
      .update(schema.attempts)
      .set({ repeat_text: text, repeat_passed: passed, repeat_similarity: Math.round(similarity * 1000) / 1000 })
      .where(eq(schema.attempts.id, id));
    return NextResponse.json({ similarity, passed });
  } catch (err) {
    return errorResponse(err);
  }
}
