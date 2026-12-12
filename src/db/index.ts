import "server-only";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { isLocalDatabaseUrl } from "@/lib/test-mode";
import * as schema from "./schema";

export type DB = NeonHttpDatabase<typeof schema>;

function create(): DB {
  const url = process.env.DATABASE_URL ?? "";
  // A local Postgres (the PGlite test server) uses the TCP driver; Neon uses HTTP.
  if (isLocalDatabaseUrl(url)) {
    // One pool per process: in a production build every route bundle evaluates this module.
    const g = globalThis as { __sdPgPool?: Pool };
    g.__sdPgPool ??= new Pool({ connectionString: url, max: 4 });
    return drizzlePg({ client: g.__sdPgPool, schema }) as unknown as DB;
  }
  return drizzleNeon({ client: neon(url), schema });
}

export const db = create();
export { schema };
