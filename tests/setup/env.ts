// Test-only secrets, generated per run. Nothing here is a real value.
import { randomBytes } from "node:crypto";

{
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.APP_PASSWORD = `test-${randomBytes(8).toString("hex")}`;
  process.env.E2E_FAKES = "1";
  // Only used to tell fakesEnabled() the database is local; integration tests mock @/db.
  process.env.DATABASE_URL = "postgres://postgres@127.0.0.1:1/test";
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.DEEPGRAM_API_KEY;
}
