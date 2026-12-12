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
    if (text.length > 1000 || target.length > 1000) throw new HttpError(400, "too long");
    const similarity = repeatSimilarity(text, target);
    const passed = similarity >= REPEAT_PASS_SIMILARITY;
    const [row] = await db
      .update(schema.attempts)
      .set({ repeat_text: text, repeat_passed: passed, repeat_similarity: Math.round(similarity * 1000) / 1000 })
      .where(eq(schema.attempts.id, id))
      .returning({ id: schema.attempts.id });
    if (!row) throw new HttpError(404, "attempt not found");
    return NextResponse.json({ similarity, passed });
  } catch (err) {
    return errorResponse(err);
  }
}
