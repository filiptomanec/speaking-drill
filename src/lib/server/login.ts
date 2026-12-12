export const LOGIN_WINDOW_MS = 15 * 60_000;
/** Failures per client IP before that IP has to wait. */
export const MAX_FAILURES_PER_IP = 5;
/** Backstop across all IPs (a distributed guesser); much higher so one attacker can't lock the owner out. */
export const MAX_FAILURES_GLOBAL = 200;

/** Vercel overwrites x-real-ip / x-forwarded-for with the real client address. */
export function clientIp(req: Request) {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "unknown";
}
