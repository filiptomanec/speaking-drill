import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { MONOLOGUE_TOPICS, type MonologueTopic } from "@/lib/monologue";
import { startRound } from "@/lib/server/monologue";

/** Starts a "Třikrát rychleji" round: picks a question of the chosen topic. */
export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = ((await req.json().catch(() => null)) ?? {}) as { topic?: unknown };
    if (!MONOLOGUE_TOPICS.includes(body.topic as MonologueTopic)) throw new HttpError(400, "bad topic");
    return NextResponse.json(await startRound(body.topic as MonologueTopic));
  } catch (err) {
    return errorResponse(err);
  }
}
