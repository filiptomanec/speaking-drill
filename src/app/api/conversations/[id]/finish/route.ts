import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { finishConversation } from "@/lib/server/conversation";

// The evaluation of the whole conversation is one AI call.
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ends the conversation and returns the evaluation and the numbers. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/conversations/[id]/finish">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    if (!UUID.test(id)) throw new HttpError(404, "Rozhovor nenalezen.");
    return NextResponse.json(await finishConversation(id));
  } catch (err) {
    return errorResponse(err);
  }
}
