import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { submitTake, validateTakeBody } from "@/lib/server/monologue";

// Take 1 and take 3 wait for an AI call.
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stores one take of a round (its transcript and timings) and returns what comes next. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/monologue/[id]/takes">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    if (!UUID.test(id)) throw new HttpError(404, "Kolo nenalezeno.");
    const body = validateTakeBody(await req.json().catch(() => null));
    return NextResponse.json(await submitTake(id, body));
  } catch (err) {
    return errorResponse(err);
  }
}
