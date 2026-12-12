import { describe, expect, it } from "vitest";
import { SITUATIONS } from "../../scripts/content-profile";
import seed from "../../content/seed.json";
import { SITUATION_CS, situationName } from "@/lib/situations";

describe("situation names", () => {
  it("every situation the generator can produce has a Czech name", () => {
    const missing = SITUATIONS.map((s) => s.key).filter((k) => !SITUATION_CS[k]);
    expect(missing).toEqual([]);
  });

  it("every situation in the seed has a Czech name", () => {
    const missing = [...new Set((seed as { situation: string }[]).map((i) => i.situation))].filter((k) => !SITUATION_CS[k]);
    expect(missing).toEqual([]);
  });

  it("an unknown key is never shown raw", () => {
    expect(situationName("call")).toBe("videohovor");
    expect(situationName("new_thing")).toBe("new thing");
  });
});
