"use client";

import { sameWords } from "@/lib/grading/target";
import { formatSeconds } from "@/lib/stats";
import type { AttemptMetrics, Grade, Item } from "@/lib/types";
import { AnnotatedText, CATEGORY_CS, SEVERITY_CS, sortErrors } from "./annotate";

/** What he answered to, in small print: the Czech sentence or the English question. */
export function PromptLine({ item }: { item: Item }) {
  return (
    <p className="text-[13px] leading-snug text-muted sm:text-sm">
      <span className="sr-only">{item.mode === "translation" ? "Věta k překladu: " : "Otázka: "}</span>
      {item.prompt}
    </p>
  );
}

/** One line: Splněno / Nesplněno, plus "pomalu" when it passed late. */
export function Verdict({ passed, onTime }: { passed: boolean | null; onTime: boolean | null }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] text-white sm:h-7 sm:w-7 sm:text-[15px] ${passed ? "bg-ok" : "bg-err"}`}
      >
        {passed ? "✓" : "✗"}
      </span>
      <p className="font-serif text-[22px] leading-tight sm:text-[28px]">
        <span>{passed ? "Splněno" : "Nesplněno"}</span>
        {passed && onTime === false && <span className="ml-2 font-sans text-base text-err">· pomalu</span>}
      </p>
    </div>
  );
}

/** The meaning note only when the meaning is off: one short line. */
export function MeaningNote({ grade }: { grade: Grade }) {
  if (grade.meaning === "full" || !grade.meaning_note_cs.trim()) return null;
  return <p className="mt-1 line-clamp-2 text-sm leading-snug text-err">{grade.meaning_note_cs}</p>;
}

/** "Řekl jsi": the learner's words with at most two mistakes struck out and corrected. */
export function SaidLine({ text, grade, typed }: { text: string; grade: Grade | null; typed?: boolean }) {
  return (
    <section>
      {/* The struck-out words say it is his sentence; the label is for screen readers (and saves a line). */}
      <p className="cap max-sm:sr-only">{typed ? "Napsal jsi" : "Řekl jsi"}</p>
      <p className="font-serif text-[18px] leading-[1.6] sm:text-[24px] sm:leading-[1.8]">
        {grade ? <AnnotatedText text={text} errors={sortErrors(grade.errors).slice(0, 2)} /> : text}
      </p>
    </section>
  );
}

/** One phrase to remember with one sentence of explanation. */
export function Tip({ grade }: { grade: Grade }) {
  const tip = grade.phrase_to_remember;
  if (!tip?.phrase) return null;
  return (
    <div>
      <p className="cap mb-1">Zapamatuj si</p>
      <p className="font-serif text-lg text-accent">{tip.phrase}</p>
      {tip.explanation_cs && <p className="mt-1 text-sm leading-relaxed text-muted">{tip.explanation_cs}</p>}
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
  return <p className="text-sm text-muted">{parts.join(" · ")}</p>;
}

function ErrorNote({ e }: { e: Grade["errors"][number] }) {
  return (
    <div>
      <p className="mb-1 text-[13px] font-semibold text-err">
        <span className="line-through decoration-1 opacity-70">{e.span}</span> → {e.correction} · {CATEGORY_CS[e.category]} ·{" "}
        {SEVERITY_CS[e.severity]}
      </p>
      <p className="text-sm leading-relaxed">{e.explanation_cs}</p>
    </div>
  );
}

/**
 * Everything beyond the essentials, collapsed: the phrase to remember, each mistake explained,
 * what was avoided, the idiomatic version, the colleague's example and the speed numbers.
 */
export function DetailsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="feedback-details"
      onClick={onToggle}
      className="flex min-h-11 items-center gap-1.5 text-left text-[13px] text-muted"
    >
      <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>
        ›
      </span>
      Podrobnosti
    </button>
  );
}

export function Details(props: {
  open: boolean;
  grade: Grade | null;
  item: Item;
  target: string;
  metrics: AttemptMetrics;
  inputMode: "voice" | "text";
}) {
  const { open, grade, item, target, metrics, inputMode } = props;
  const errors = grade ? sortErrors(grade.errors) : [];
  const idiomatic = grade?.natural_idiomatic?.trim() ?? "";
  return (
    <section>
      {open && (
        <div id="feedback-details" className="flex flex-col gap-5 border-t border-line pt-4 pb-4">
          {grade && <Tip grade={grade} />}
          {errors.length > 0 && (
            <div className="flex flex-col gap-4">
              <p className="cap">Chyby</p>
              {errors.map((e, i) => (
                <ErrorNote key={i} e={e} />
              ))}
            </div>
          )}
          {grade?.avoided_hard_part && grade.avoided_note_cs && (
            <div>
              <p className="cap mb-1">Vyhnul ses</p>
              <p className="text-sm leading-relaxed">{grade.avoided_note_cs}</p>
            </div>
          )}
          {idiomatic && !sameWords(idiomatic, target) && (
            <div>
              <p className="cap mb-1">Idiomatičtěji</p>
              <p className="font-serif text-lg leading-snug">{idiomatic}</p>
            </div>
          )}
          {item.reference_answers[0] && (
            <div>
              <p className="cap mb-1">Jak by to řekl kolega · příklad</p>
              <p className="font-serif text-lg leading-snug italic">{item.reference_answers[0]}</p>
            </div>
          )}
          <div>
            <p className="cap mb-1">Rychlost</p>
            <SpeedLine metrics={metrics} item={item} inputMode={inputMode} />
            {metrics.retried && <p className="mt-1 text-[13px] text-muted">Opakovaný pokus: rychlost se do statistik nepočítá.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
