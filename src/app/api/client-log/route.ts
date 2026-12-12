import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";

/** Audio diagnostics from the owner's device: written to the server log, nothing is stored. */
export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const text = await req.text();
    if (text.length > 20_000) throw new HttpError(413, "too long");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "bad body");
    }
    console.log("[audio]", JSON.stringify(body));
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
