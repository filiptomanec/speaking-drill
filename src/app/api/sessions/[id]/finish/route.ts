import { asc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, requireOwner } from "@/lib/auth";
import { median } from "@/lib/metrics";

export async function POST(req: NextRequest, ctx: RouteContext<"/api/sessions/[id]/finish">) {
  try {
    const { id } = await ctx.params;
    await requireOwner(req);
    const a = schema.attempts;
    const attempts = await db
      .select({
        passed: a.passed,
        on_time: a.on_time,
        excluded: a.excluded,
        is_new_item: a.is_new_item,
        first_word_latency_ms: a.first_word_latency_ms,
        words_per_minute: a.words_per_minute,
        ms_per_reference_word: a.ms_per_reference_word,
        prompt: schema.items.prompt,
      })
      .from(a)
      .innerJoin(schema.items, eq(schema.items.id, a.item_id))
      .where(eq(a.session_id, id))
      .orderBy(asc(a.created_at));
    const valid = attempts.filter((x) => !x.excluded && x.passed !== null);
    const passed = valid.filter((x) => x.passed);
    const passedOnTime = passed.filter((x) => x.on_time);
    // Speed only from passed answers to new items, as in the weekly stats.
    const nums = (k: "first_word_latency_ms" | "words_per_minute" | "ms_per_reference_word") =>
      passed.filter((x) => x.is_new_item).map((x) => Number(x[k])).filter((v) => Number.isFinite(v) && v > 0);
    const summary = {
      attempts: valid.length,
      excluded: attempts.length - valid.length,
      passed: passed.length,
      passedOnTime: passedOnTime.length,
      newItems: valid.filter((x) => x.is_new_item).length,
      newPassedOnTime: valid.filter((x) => x.is_new_item && x.passed && x.on_time).length,
      medianLatencyMs: median(nums("first_word_latency_ms")),
      medianWpm: median(nums("words_per_minute")),
      medianMsPerRefWord: median(nums("ms_per_reference_word")),
      latencyN: nums("first_word_latency_ms").length,
      wpmN: nums("words_per_minute").length,
      msPerRefWordN: nums("ms_per_reference_word").length,
      // Same rule as the review queue (recomputeProgress): failed, or passed but too slow.
      toReview: valid
        .filter((x) => !x.passed || x.on_time === false)
        .map((x) => ({ prompt: x.prompt, passed: x.passed, onTime: x.on_time })),
    };
    await db.update(schema.sessions).set({ ended_at: new Date(), summary }).where(eq(schema.sessions.id, id));
    return NextResponse.json(summary);
  } catch (err) {
    return errorResponse(err);
  }
}
