import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { MAX_TTS_CHARS } from "@/lib/config";
import { consumeSpeechBudget } from "@/lib/server/db";
import { synthesize } from "@/lib/speech/deepgram";

export const maxDuration = 30;

/** Reads one sentence aloud (the question or the sentence to repeat). Nothing is stored. */
export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) throw new HttpError(400, "bad body");
    if (text.length > MAX_TTS_CHARS) throw new HttpError(413, "too long");
    await consumeSpeechBudget();
    const spoken = await synthesize(text);
    return new NextResponse(spoken.audio, {
      headers: { "Content-Type": spoken.contentType, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
