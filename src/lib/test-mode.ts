// Fake grader/transcriber switch for local tests. It can never turn on in a Vercel
// deployment: it needs no Vercel env, and E2E_FAKES also needs a database on localhost.

export function isLocalDatabaseUrl(url: string | undefined) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function fakesEnabled() {
  if (process.env.VERCEL || process.env.VERCEL_ENV) return false;
  if (process.env.E2E_FAKES === "1") return isLocalDatabaseUrl(process.env.DATABASE_URL);
  // Older dev switch: GRADER=mock in `next dev` only.
  return process.env.GRADER === "mock" && process.env.NODE_ENV !== "production";
}
