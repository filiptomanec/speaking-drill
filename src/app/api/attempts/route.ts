import { and, count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { MAX_RESPONSE_CHARS } from "@/lib/config";
import { isOnTime, referenceWordCount, speechMetrics, typingMetrics } from "@/lib/metrics";
import { assertGradeBudget, loadItem } from "@/lib/server/db";
import { gradeStoredAttempt } from "@/lib/server/grading";
import type { AttemptMetrics, AttemptResult, SubmitAttemptBody } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    await requireOwner(req);
    const body = (await req.json()) as SubmitAttemptBody;
    if (!body.sessionId || !body.itemId) throw new HttpError(400, "missing ids");
    if (body.inputMode !== "voice" && body.inputMode !== "text") throw new HttpError(400, "bad inputMode");
    if (body.responseText != null && typeof body.responseText !== "string") throw new HttpError(400, "bad responseText");
    if ((body.responseText ?? "").length > MAX_RESPONSE_CHARS) {
      throw new HttpError(400, `Odpověď je příliš dlouhá (max. ${MAX_RESPONSE_CHARS} znaků).`);
    }
    if (body.words != null && (!Array.isArray(body.words) || body.words.length > 2000)) throw new HttpError(400, "bad words");
    await assertGradeBudget();

    const item = await loadItem(body.itemId);
    const refWords = referenceWordCount(item.reference_answers);

    let metrics: AttemptMetrics;
    if (body.inputMode === "voice") {
      metrics = speechMetrics({
        words: body.words ?? [],
        recordingOffsetMs: body.recordingOffsetMs ?? 0,
        referenceWordCount: refWords,
        mode: item.mode,
      });
    } else {
      if (!body.typing) throw new HttpError(400, "missing typing data");
      metrics = typingMetrics(body.typing, refWords, item.mode);
    }
    const retried = body.retried === true;
    if (retried) metrics = { ...metrics, retried: true };
    const onTimeIfPassed = isOnTime(item.mode, body.inputMode, metrics);
    // A retried try never feeds the speed columns used by stats (raw values stay in `metrics`).
    const speed = retried ? null : metrics;

    const [{ n: prior }] = await db
      .select({ n: count() })
      .from(schema.attempts)
      .where(and(eq(schema.attempts.item_id, item.id), eq(schema.attempts.excluded, false)));
    // A retry is not a fresh first look at the item, so it stays out of the new-item rate.
    const isNewItem = prior === 0 && !retried;

    const [row] = await db
      .insert(schema.attempts)
      .values({
        session_id: body.sessionId,
        item_id: item.id,
        mode: item.mode,
        input_mode: body.inputMode,
        is_new_item: isNewItem,
        response_text: body.responseText ?? "",
        transcript_words: body.words ?? null,
        recording_offset_ms: body.recordingOffsetMs ?? null,
        typing: body.typing ?? null,
        first_word_latency_ms: speed?.firstWordLatencyMs ?? null,
        total_time_ms: speed?.totalTimeMs ?? null,
        speech_duration_ms: metrics.speechDurationMs,
        words_per_minute: speed?.wordsPerMinute ?? null,
        ms_per_reference_word: speed?.msPerReferenceWord ?? null,
        pause_count: metrics.pauseCount,
        long_pause_ms: metrics.longestPauseMs,
        filler_count: metrics.fillerCount,
        metrics: { ...metrics, elapsedMs: body.elapsedMs ?? null, referenceWordCount: refWords },
      })
      .returning({ id: schema.attempts.id });

    const graded = await gradeStoredAttempt({
      attemptId: row.id,
      item,
      responseText: body.responseText ?? "",
      inputMode: body.inputMode,
      onTimeIfPassed,
    });

    const result: AttemptResult = {
      attemptId: row.id,
      passed: graded.passed,
      onTime: graded.onTime,
      grade: graded.grade,
      gradingError: graded.error,
      metrics,
      isNewItem,
    };
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
