// Two real generation requests with the same parameters as `pnpm content:generate`
// (sent directly instead of as a batch). Writes nothing to the database.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { MODELS } from "@/lib/config";
import { checkItem, drawCells, format, requestParams, toItemRow } from "../../scripts/content-lib";

describe.skipIf(!process.env.ANTHROPIC_API_KEY)("content generator (real Claude, dry)", () => {
  it("produces valid items for two cells", { timeout: 300_000 }, async () => {
    const client = new Anthropic();
    const cells = drawCells(2, new Map());
    for (const cell of cells) {
      const msg = await client.messages.create(requestParams(cell, [], MODELS.contentGenerator));
      expect(msg.stop_reason).not.toBe("refusal");
      const text = msg.content.find((b) => b.type === "text");
      expect(text?.type).toBe("text");
      const item = format.parse((text as { text: string }).text);
      console.log(`[${cell.mode} · ${cell.topic.key} · L${cell.level}] ${item.prompt}\n   → ${item.reference_answers.join(" | ")}`);
      // The checks decide length, target phrase and banned patterns; the model has to pass them.
      expect(checkItem(cell, item)).toEqual([]);
      const row = toItemRow(cell, item, msg.model);
      expect(row).not.toBeNull();
      // A short Czech sentence ("Jsi na mute.") may have no diacritics, so only the English side is checked.
      expect(row!.reference_answers[0]).not.toMatch(/[čďěňřšťůž]/i);
    }
  });
});
