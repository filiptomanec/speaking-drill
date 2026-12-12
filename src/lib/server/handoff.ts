import "server-only";
import { createHash, randomInt } from "node:crypto";

export const HANDOFF_TTL_MS = 10 * 60_000;
export const HANDOFF_MAX_ATTEMPTS = 5;

export function newHandoffCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashHandoffCode(code: string, id: string) {
  return createHash("sha256").update(`${id}:${code}`).digest("hex");
}

export function allowedEmails() {
  return (process.env.ALLOWED_EMAIL ?? "")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
