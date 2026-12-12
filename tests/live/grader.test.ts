// Real Claude grader against the labelled eval set. Skips without ANTHROPIC_API_KEY.
// Run: pnpm test:live tests/live/grader.test.ts   (≈ 27 Sonnet calls at low effort + 1 Opus call)
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClaudeGrader, computePassed, GradeSchema } from "@/lib/grading/grade";
import { MODELS } from "@/lib/config";
import { EVAL_CASES } from "./grader-eval-cases";
import { seedItem } from "./seed-items";

const hasKey = !!process.env.ANTHROPIC_API_KEY;

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

describe.skipIf(!hasKey)("grader eval (real Claude)", () => {
  it(`agrees with the labels on ${EVAL_CASES.length} answers`, { timeout: 600_000 }, async () => {
    const grader = new ClaudeGrader(MODELS.grader);
    const results = await pool(EVAL_CASES, 5, async (c) => {
      const started = Date.now();
      try {
        const out = await grader.grade({ item: seedItem(c.item), responseText: c.answer, inputMode: c.input });
        const parsed = GradeSchema.safeParse(out.grade);
        return { ...c, ms: Date.now() - started, model: out.model, schemaOk: parsed.success, got: computePassed(out.grade), meaning: out.grade.meaning, errors: out.grade.errors.length, note: out.grade.meaning_note_cs, error: null as string | null };
      } catch (e) {
        return { ...c, ms: Date.now() - started, model: null, schemaOk: false, got: null, meaning: null, errors: 0, note: "", error: String(e) };
      }
    });
    const ms = results.map((r) => r.ms).sort((a, b) => a - b);
    const report = {
      model: MODELS.grader,
      at: new Date().toISOString(),
      agree: results.filter((r) => r.got === r.pass).length,
      total: results.length,
      latencyMs: { median: ms[Math.floor(ms.length / 2)], p90: ms[Math.floor(ms.length * 0.9)], max: ms[ms.length - 1] },
      disagreements: results.filter((r) => r.got !== r.pass),
      results,
    };
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/grader-eval.json", JSON.stringify(report, null, 2));
    console.log(`grader eval: ${report.agree}/${report.total} agree; latency median ${report.latencyMs.median} ms, p90 ${report.latencyMs.p90} ms`);
    for (const d of report.disagreements) console.log(`  ✗ ${d.id} (${d.why}): expected ${d.pass}, got ${d.got} ${d.error ?? d.note}`);

    expect(results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);
    expect(results.every((r) => r.schemaOk)).toBe(true);
    expect(report.disagreements.map((d) => d.id)).toEqual([]);
  });

  it("second opinion (dispute model) returns a valid grade", async () => {
    const out = await new ClaudeGrader(MODELS.disputeGrader).grade(
      { item: seedItem(3), responseText: "It's not needed today, by the end of the sprint is enough.", inputMode: "text" },
      { secondOpinion: true },
    );
    expect(GradeSchema.safeParse(out.grade).success).toBe(true);
    expect(computePassed(out.grade)).toBe(true);
    expect(out.model).toMatch(/^claude-/);
  });
});
