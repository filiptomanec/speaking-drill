import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { CONVERSATION_TOPICS, type ConversationTopic } from "@/lib/conversation";
import { startConversation } from "@/lib/server/conversation";

/** Starts a "Rozhovor": picks a scenario of the chosen topic; the first question is fixed. */
export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = ((await req.json().catch(() => null)) ?? {}) as { topic?: unknown };
    if (!CONVERSATION_TOPICS.includes(body.topic as ConversationTopic)) throw new HttpError(400, "bad topic");
    return NextResponse.json(await startConversation(body.topic as ConversationTopic));
  } catch (err) {
    return errorResponse(err);
  }
}
