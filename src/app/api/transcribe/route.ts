import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { consumeTranscribeBudget } from "@/lib/server/db";
import { getTranscriber } from "@/lib/transcription/deepgram";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const contentType = req.headers.get("content-type") ?? "application/octet-stream";
    const audio = await req.arrayBuffer();
    if (audio.byteLength < 200) throw new HttpError(400, "Nahrávka je prázdná.");
    if (audio.byteLength > 4_000_000) throw new HttpError(413, "Nahrávka je příliš dlouhá.");
    await consumeTranscribeBudget();
    // The audio is only forwarded for transcription and never stored.
    const transcript = await getTranscriber().transcribe(audio, contentType);
    return NextResponse.json(transcript);
  } catch (err) {
    return errorResponse(err);
  }
}
