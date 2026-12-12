import "server-only";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function readCookie(req: Request, name: string) {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Throws 401 unless the request carries a valid session cookie (checked again behind the proxy). */
export async function requireOwner(req: Request) {
  if (!(await verifySessionToken(readCookie(req, SESSION_COOKIE)))) throw new HttpError(401, "unauthorized");
}

export function errorResponse(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error(err);
  const message = err instanceof Error ? err.message : "internal error";
  return NextResponse.json({ error: message }, { status: 500 });
}
