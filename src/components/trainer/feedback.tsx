"use client";

import { useState } from "react";
import { countWords } from "@/lib/metrics";
import { formatSeconds } from "@/lib/stats";
import type { AttemptMetrics, Grade, Item } from "@/lib/types";
import { AnnotatedText, CATEGORY_CS, DiffText, SEVERITY_CS, sortErrors } from "./annotate";

const MEANING_CS: Record<Grade["meaning"], string> = {
  full: "význam sedí",
  minor_shift: "drobný posun významu",
  partial: "význam jen částečně",
  wrong: "jiný význam",
  no_answer: "bez odpovědi",
};

export function repeatTarget(grade: Grade) {
  return countWords(grade.minimal_correction) <= 30 ? grade.minimal_correction : grade.natural_simple;
}

export function Verdict({ passed, onTime, grade }: { passed: boolean | null; onTime: boolean | null; grade: Grade }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span
        aria-hidden="true"
        className={`flex h-7 w-7 items-center justify-center rounded-full text-[15px] text-white ${
          passed ? "bg-ok" : "bg-err"
        }`}
      >
        {passed ? "✓" : "✗"}
      </span>
      <span className="font-serif text-2xl sm:text-[28px]">{passed ? "Splněno" : "Nesplněno"}</span>
      {passed && onTime === false && <span className="text-sm text-err">ale pomalu</span>}
      <span className="text-sm text-muted sm:ml-1">{MEANING_CS[grade.meaning]}</span>
    </div>
  );
}

export function SpeedLine({ metrics, item, inputMode }: { metrics: AttemptMetrics; item: Item; inputMode: "voice" | "text" }) {
  const parts: string[] = [];
  if (inputMode === "voice") {
    if (metrics.firstWordLatencyMs != null) parts.push(`první slovo ${formatSeconds(metrics.firstWordLatencyMs)}`);
    if (item.mode === "translation" && metrics.msPerReferenceWord != null)
      parts.push(`${formatSeconds(metrics.msPerReferenceWord)}/slovo`);
    if (metrics.wordsPerMinute != null) parts.push(`${Math.round(metrics.wordsPerMinute)} slov/min`);
    if (metrics.pauseCount != null) parts.push(`pauzy ${metrics.pauseCount}`);
    if (metrics.fillerCount) parts.push(`výplně ${metrics.fillerCount}`);
  } else {
    if (metrics.firstWordLatencyMs != null) parts.push(`první úhoz ${formatSeconds(metrics.firstWordLatencyMs)}`);
    if (metrics.totalTimeMs != null) parts.push(`celkem ${formatSeconds(metrics.totalTimeMs)}`);
    if (item.mode === "translation" && metrics.msPerReferenceWord != null)
      parts.push(`${formatSeconds(metrics.msPerReferenceWord)}/slovo`);
  }
  if (!parts.length) return null;
  return <p className="text-xs text-muted sm:text-[13px]">{parts.join(" · ")}</p>;
}

export function ErrorNotes({ grade }: { grade: Grade }) {
  const [open, setOpen] = useState(false);
  const errors = sortErrors(grade.errors);
  if (!errors.length) {
    return <p className="text-sm text-muted">Žádné chyby.</p>;
  }
  // Mobile shows 1 highlighted note, desktop 2; the rest is collapsed.
  const collapsedMobile = errors.length - 1;
  const collapsedDesktop = Math.max(0, errors.length - 2);
  return (
    <div>
      <div className="grid gap-x-7 gap-y-4 border-t border-b border-line py-4 sm:grid-cols-2">
        <ErrorNote e={errors[0]} />
        {errors[1] && <ErrorNote e={errors[1]} className="hidden sm:block" />}
      </div>
      {collapsedMobile > 0 && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`mt-1 min-h-10 text-[13px] text-muted underline underline-offset-4 ${
            collapsedDesktop === 0 ? "sm:hidden" : ""
          }`}
        >
          {open ? "Skrýt další poznámky" : "Další poznámky"}
          {!open && (
            <>
              <span className="sm:hidden"> ({collapsedMobile})</span>
              <span className="hidden sm:inline"> ({collapsedDesktop})</span>
            </>
          )}
        </button>
      )}
      {open && (
        <div className="mt-2 flex flex-col gap-4">
          {errors[1] && <ErrorNote e={errors[1]} className="sm:hidden" />}
          {errors.slice(2).map((e, i) => (
            <ErrorNote key={i} e={e} />
          ))}
        </div>
      )}
    </div>
  );
}

function ErrorNote({ e, className = "" }: { e: Grade["errors"][number]; className?: string }) {
  return (
    <div className={className}>
      <p className="mb-1 text-[13px] font-semibold text-err">
        <span className="line-through decoration-1 opacity-70">{e.span}</span> → {e.correction} · {CATEGORY_CS[e.category]} ·{" "}
        {SEVERITY_CS[e.severity]}
      </p>
      <p className="text-sm leading-relaxed">{e.explanation_cs}</p>
    </div>
  );
}

export function GradeBody({ grade, responseText }: { grade: Grade; responseText: string }) {
  const sorted = sortErrors(grade.errors);
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="cap mb-1">Co jsi řekl</p>
        <p className="pt-3 font-serif text-[21px] leading-[2.15] sm:pt-4 sm:text-[28px] sm:leading-[2.1]">
          <AnnotatedText text={responseText} errors={sorted.slice(0, 2)} />
        </p>
      </div>
      {grade.meaning_note_cs && <p className="text-sm leading-relaxed text-muted">{grade.meaning_note_cs}</p>}
      <ErrorNotes grade={grade} />
      {grade.avoided_hard_part && grade.avoided_note_cs && (
        <p className="text-sm leading-relaxed">
          <span className="cap mr-2">Vyhnul ses</span>
          {grade.avoided_note_cs}
        </p>
      )}
      {grade.minimal_correction && grade.minimal_correction.trim() !== responseText.trim() && (
        <div>
          <p className="cap mb-1">Tvoje věta opravená</p>
          <p className="font-serif text-lg leading-relaxed sm:text-xl">
            <DiffText original={responseText} corrected={grade.minimal_correction} />
          </p>
        </div>
      )}
    </div>
  );
}

export function GradeAside({ grade, item }: { grade: Grade | null; item: Item }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="cap mb-1">Jak by to řekl kolega · příklad</p>
        <p className="font-serif text-lg leading-snug italic sm:text-xl">{item.reference_answers[0]}</p>
      </div>
      {grade && (
        <>
          <div>
            <p className="cap mb-1">Jednodušeji</p>
            <p className="font-serif text-[17px] leading-snug">{grade.natural_simple}</p>
          </div>
          <div>
            <p className="cap mb-1">Idiomatičtěji</p>
            <p className="font-serif text-[17px] leading-snug">{grade.natural_idiomatic}</p>
          </div>
          {grade.phrase_to_remember?.phrase && (
            <div className="border-t border-line pt-4">
              <p className="cap mb-1">Zapamatuj si</p>
              <p className="font-serif text-2xl text-accent">{grade.phrase_to_remember.phrase}</p>
              <p className="mt-1 text-sm text-muted">{grade.phrase_to_remember.explanation_cs}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
