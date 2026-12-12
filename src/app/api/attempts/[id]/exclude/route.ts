import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { recomputeProgress } from "@/lib/server/db";

/** "Tohle jsem neřekl" – transcription error, drop the attempt from all stats. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/attempts/[id]/exclude">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    const [row] = await db
      .update(schema.attempts)
      .set({ excluded: true, excluded_reason: "transcription_error" })
      .where(eq(schema.attempts.id, id))
      .returning({ item_id: schema.attempts.item_id });
    if (!row) throw new HttpError(404, "attempt not found");
    await recomputeProgress(row.item_id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
