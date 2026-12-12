import { NextResponse } from "next/server";
import { errorResponse, requireOwner } from "@/lib/auth";

/** Version of the deployment that answers now; an open page compares it with its own. */
export async function GET(req: Request) {
  try {
    await requireOwner(req);
    return NextResponse.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? "dev" }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
