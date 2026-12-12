import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { SESSION_COOKIE, createSessionToken } from "@/lib/session";

export { db, schema };

type Handler = (req: never, ctx: never) => Promise<Response>;

export async function ownerCookie() {
  return `${SESSION_COOKIE}=${await createSessionToken()}`;
}

/** Calls a route handler like Next would, with the owner's cookie unless `cookie: null`. */
export async function call(
  handler: Handler,
  opts: { body?: unknown; raw?: BodyInit; cookie?: string | null; headers?: Record<string, string>; params?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...opts.headers };
  const cookie = opts.cookie === undefined ? await ownerCookie() : opts.cookie;
  if (cookie) headers.cookie = cookie;
  let body: BodyInit | undefined = opts.raw;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const req = new Request("http://localhost/api/test", { method: "POST", headers, body });
  const res = await handler(req as never, { params: Promise.resolve(opts.params ?? {}) } as never);
  const json = await res.json().catch(() => null);
  return { status: res.status, json: json as Record<string, unknown> & Record<string, never>, res };
}

export async function items(mode?: "translation" | "quick_answer") {
  const all = await db.select().from(schema.items);
  return mode ? all.filter((i) => i.mode === mode) : all;
}

export async function newSession(mode: "translation" | "quick_answer" = "translation", inputMode: "voice" | "text" = "text") {
  const [s] = await db.insert(schema.sessions).values({ mode, input_mode: inputMode, planned_minutes: 5 }).returning();
  return s;
}

export async function attempt(id: string) {
  const [a] = await db.select().from(schema.attempts).where(eq(schema.attempts.id, id));
  return a;
}

export async function progress(itemId: string) {
  const [p] = await db.select().from(schema.itemProgress).where(eq(schema.itemProgress.item_id, itemId));
  return p ?? null;
}

export const fastTyping = { firstKeyMs: 900, totalMs: 6000, keystrokes: 60, pasteBlocked: 0 };
export const slowTyping = { firstKeyMs: 20_000, totalMs: 90_000, keystrokes: 60, pasteBlocked: 0 };
export const LONG_ANSWER = "We will not make it by Friday unless the backend delivers the API";
