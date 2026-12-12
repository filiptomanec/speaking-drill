import { NextResponse } from "next/server";
import { errorResponse, HttpError, requireOwner } from "@/lib/auth";
import { isOnTime, referenceWordCount, speechMetrics, typingMetrics } from "@/lib/metrics";
import { assertGradeBudget, loadItem } from "@/lib/server/db";
import { gradeStoredAttempt } from "@/lib/server/grading";
import type { AttemptMetrics, AttemptResult, SubmitAttemptBody } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { supabase, user } = await requireOwner();
    const body = (await req.json()) as SubmitAttemptBody;
    if (!body.sessionId || !body.itemId) throw new HttpError(400, "missing ids");
    await assertGradeBudget(supabase, user.id);

    const item = await loadItem(supabase, body.itemId);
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
    const onTimeIfPassed = isOnTime(item.mode, body.inputMode, metrics);

    const { count: prior } = await supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("item_id", item.id)
      .eq("excluded", false);
    const isNewItem = (prior ?? 0) === 0;

    const { data: row, error } = await supabase
      .from("attempts")
      .insert({
        session_id: body.sessionId,
        item_id: item.id,
        mode: item.mode,
        input_mode: body.inputMode,
        is_new_item: isNewItem,
        response_text: body.responseText ?? "",
        transcript_words: body.words ?? null,
        recording_offset_ms: body.recordingOffsetMs ?? null,
        typing: body.typing ?? null,
        first_word_latency_ms: metrics.firstWordLatencyMs,
        total_time_ms: metrics.totalTimeMs,
        speech_duration_ms: metrics.speechDurationMs,
        words_per_minute: metrics.wordsPerMinute,
        ms_per_reference_word: metrics.msPerReferenceWord,
        pause_count: metrics.pauseCount,
        long_pause_ms: metrics.longestPauseMs,
        filler_count: metrics.fillerCount,
        metrics: { ...metrics, elapsedMs: body.elapsedMs ?? null, referenceWordCount: refWords },
      })
      .select("id")
      .single();
    if (error) throw error;

    const graded = await gradeStoredAttempt({
      supabase,
      userId: user.id,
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
