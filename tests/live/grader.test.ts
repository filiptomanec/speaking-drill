// Real Claude grader against the labelled eval set. Skips without ANTHROPIC_API_KEY.
// Run: pnpm test:live tests/live/grader.test.ts   (≈ 27 Sonnet calls at low effort + 1 Opus call)
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClaudeGrader, computePassed, GradeSchema } from "@/lib/grading/grade";
import { countWords, tokens } from "@/lib/metrics";
import { MODELS } from "@/lib/config";
import { EVAL_CASES } from "./grader-eval-cases";
import { seedItem } from "./seed-items";

const hasKey = !!process.env.ANTHROPIC_API_KEY;

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
// USD per million tokens (Sonnet 5.5 / Opus 5.5; cache write = 1.25 x input, cache read as listed).
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
};
function costUsd(model: string, u: Usage) {
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"];
  return (
    ((u.input_tokens ?? 0) * p.input +
      (u.cache_creation_input_tokens ?? 0) * p.input * 1.25 +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.output_tokens ?? 0) * p.output) /
    1e6
  );
}
const usageOf = (raw: unknown) => ((raw as { usage?: Usage }).usage ?? {}) as Usage;
/** Share of the target's words that come from the learner's own answer (1 = only his words). */
function ownWords(answer: string, target: string) {
  const mine = new Set(tokens(answer));
  const t = tokens(target);
  return t.length ? t.filter((w) => mine.has(w)).length / t.length : 0;
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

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
        const usage = usageOf(out.raw);
        const target = out.grade.target_sentence;
        return { ...c, ms: Date.now() - started, model: out.model, schemaOk: parsed.success, got: computePassed(out.grade), meaning: out.grade.meaning, errors: out.grade.errors.length, note: out.grade.meaning_note_cs, target, ownWords: ownWords(c.answer, target), targetWords: countWords(target), usage, usd: costUsd(out.model, usage), grade: out.grade, error: null as string | null };
      } catch (e) {
        return { ...c, ms: Date.now() - started, model: null, schemaOk: false, got: null, meaning: null, errors: 0, note: "", target: "", ownWords: 0, targetWords: 0, usage: {} as Usage, usd: 0, grade: null, error: String(e) };
      }
    });
    const ms = results.map((r) => r.ms).sort((a, b) => a - b);
    const report = {
      model: MODELS.grader,
      at: new Date().toISOString(),
      agree: results.filter((r) => r.got === r.pass).length,
      total: results.length,
      latencyMs: { median: ms[Math.floor(ms.length / 2)], p90: ms[Math.floor(ms.length * 0.9)], max: ms[ms.length - 1] },
      usdTotal: results.reduce((sum, r) => sum + r.usd, 0),
      usdPerAnswer: results.reduce((sum, r) => sum + r.usd, 0) / results.length,
      tokensMedian: {
        input: median(results.map((r) => (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0))),
        output: median(results.map((r) => r.usage.output_tokens ?? 0)),
      },
      // "Řekni to takhle": how much of it is the learner's own wording (passed answers).
      targetOwnWordsMedian: median(results.filter((r) => r.got).map((r) => r.ownWords)),
      disagreements: results.filter((r) => r.got !== r.pass),
      results,
    };
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/grader-eval.json", JSON.stringify(report, null, 2));
    console.log(
      `grader eval: ${report.agree}/${report.total} agree; latency median ${report.latencyMs.median} ms, p90 ${report.latencyMs.p90} ms; ` +
        `USD ${report.usdPerAnswer.toFixed(4)} per answer, tokens median in ${report.tokensMedian.input} / out ${report.tokensMedian.output}`,
    );
    for (const d of report.disagreements) console.log(`  ✗ ${d.id} (${d.why}): expected ${d.pass}, got ${d.got} ${d.error ?? d.note}`);
    console.log(`target sentences (own words median ${report.targetOwnWordsMedian.toFixed(2)}):`);
    for (const r of results)
      console.log(
        `  ${r.id} [${r.got ? "pass" : "fail"}, own ${r.ownWords.toFixed(2)}]\n    said:   ${r.answer}\n    target: ${r.target}\n    note:   ${r.note}\n    errors: ${(r.grade?.errors ?? []).map((e) => `${e.span} → ${e.correction}`).join(" | ")}`,
      );

    expect(results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);
    expect(results.every((r) => r.schemaOk)).toBe(true);
    expect(report.disagreements.map((d) => d.id)).toEqual([]);
    // One target sentence for every answer, short enough to say again in one go…
    for (const r of results) {
      expect(r.target.trim(), r.id).not.toBe("");
      expect(r.targetWords, `${r.id}: ${r.target}`).toBeLessThanOrEqual(seedItem(r.item).mode === "translation" ? 30 : 45);
    }
    // …and for passed answers built from the learner's own words, not swapped for a reference.
    for (const r of results.filter((x) => x.got)) expect(r.ownWords, `${r.id}: "${r.answer}" → "${r.target}"`).toBeGreaterThanOrEqual(0.4);
    expect(report.targetOwnWordsMedian).toBeGreaterThanOrEqual(0.6);
    // Short enough for a phone: error spans and corrections of a few words, a one-line meaning note.
    // The model still writes the odd longer fix (the screen then only strikes the span out), so
    // the bar is "nearly all short, none really long".
    const words = (x: string) => x.trim().split(/\s+/).filter(Boolean).length;
    const allErrors = results.flatMap((r) => (r.grade?.errors ?? []).map((e) => ({ id: r.id, ...e })));
    const short = allErrors.filter((e) => words(e.span) <= 4 && words(e.correction) <= 4);
    console.log(`short errors: ${short.length}/${allErrors.length}`);
    expect(short.length / allErrors.length).toBeGreaterThanOrEqual(0.8);
    for (const e of allErrors) expect(words(e.span) + words(e.correction), `${e.id}: ${e.span} → ${e.correction}`).toBeLessThanOrEqual(14);
    for (const r of results) {
      expect(r.note.length, `${r.id} note: ${r.note}`).toBeLessThanOrEqual(90);
    }
  });

  it("second opinion (dispute model) returns a valid grade", async () => {
    const started = Date.now();
    const out = await new ClaudeGrader(MODELS.disputeGrader).grade(
      { item: seedItem(3), responseText: "It's not needed today, by the end of the sprint is enough.", inputMode: "text" },
      { secondOpinion: true },
    );
    expect(GradeSchema.safeParse(out.grade).success).toBe(true);
    expect(computePassed(out.grade)).toBe(true);
    expect(out.model).toMatch(/^claude-/);
    const usage = usageOf(out.raw);
    console.log(`second opinion: ${Date.now() - started} ms, USD ${costUsd(out.model, usage).toFixed(4)}, ${JSON.stringify(usage)}`);
  });
});
