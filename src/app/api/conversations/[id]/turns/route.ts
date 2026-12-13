import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { submitTurn, validateTurnBody } from "@/lib/server/conversation";

// Every answer waits for the next question from the AI.
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stores his answer to the current question and returns the next question (or the end). */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/conversations/[id]/turns">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    if (!UUID.test(id)) throw new HttpError(404, "Rozhovor nenalezen.");
    const body = validateTurnBody(await req.json().catch(() => null));
    return NextResponse.json(await submitTurn(id, body));
  } catch (err) {
    return errorResponse(err);
  }
}
