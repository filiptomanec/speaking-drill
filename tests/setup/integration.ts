import { vi } from "vitest";

// Each test file gets its own fresh in-memory database with the 20 seed items.
vi.mock("@/db", async () => {
  const { createTestDb } = await import("./test-db");
  const schema = await import("../../src/db/schema");
  const { db, client } = await createTestDb();
  return { db, schema, __client: client };
});
