// Drizzle client for CLI scripts (src/db/index.ts is server-only for the app).
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", quiet: true });
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "../src/db/schema";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (.env.local)");
export const db = drizzle({ client: neon(process.env.DATABASE_URL), schema });
export { schema };
