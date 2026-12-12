"use client";

import { type CSSProperties, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Icon, VerdictMark, outcomeOf } from "@/components/ink";
import { sameWords } from "@/lib/grading/target";
import { formatSeconds } from "@/lib/stats";
import type { AttemptMetrics, Grade, Item } from "@/lib/types";
import { AnnotatedText, CATEGORY_CS, SEVERITY_CS, sortErrors } from "./annotate";

/** What he answered to, in small print: the Czech sentence or the English question (at most two lines). */
export function PromptLine({ item }: { item: Item }) {
  return (
    <p className="anim-up line-clamp-2 text-[13px] leading-[1.35] text-muted sm:text-[15px]">
      <span className="sr-only">{item.mode === "translation" ? "Věta k překladu: " : "Otázka: "}</span>
      {item.prompt}
    </p>
  );
}

/**
 * One line: a drawn mark (tick / clock / cross) and the word. Re-keyed by the caller when a
 * second opinion changes the verdict, so the mark draws again.
 */
export function Verdict({ passed, onTime, excluded }: { passed: boolean | null; onTime: boolean | null; excluded?: boolean }) {
  if (excluded) {
    return (
      <div className="flex min-h-9 items-center gap-2.5">
        <p className="font-serif text-[24px] leading-[1.1] text-muted sm:text-[27px]">Vyřazeno</p>
      </div>
    );
  }
  const kind = outcomeOf(passed, onTime) ?? "fail";
  return (
    <div className="flex min-h-9 items-center gap-2.5">
      <VerdictMark kind={kind} draw size={32} />
      <p className="font-serif text-[24px] leading-[1.1] sm:text-[27px]">
        <span>{passed ? "Splněno" : "Nesplněno"}</span>
        {kind === "slow" && (
          <span className="ml-1 align-middle font-sans text-[14px] font-semibold text-slow">
            <span aria-hidden="true">· </span>
            <span className="sr-only">, </span>pomalu
          </span>
        )}
      </p>
    </div>
  );
}

/** The meaning note only when the meaning is off: one short line. */
export function MeaningNote({ grade }: { grade: Grade }) {
  if (grade.meaning === "full" || !grade.meaning_note_cs.trim()) return null;
  return <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-err">{grade.meaning_note_cs}</p>;
}

/** "Řekl jsi": the learner's words with at most two mistakes struck out and corrected. */
export function SaidLine({ text, grade, typed }: { text: string; grade: Grade | null; typed?: boolean }) {
  return (
    <section className="anim-up [animation-delay:120ms]">
      <p className="cap">{typed ? "Napsal jsi" : "Řekl jsi"}</p>
      <p className="font-serif text-[18px] leading-[1.6] sm:text-[25px] sm:leading-[1.95]">
        {grade ? <AnnotatedText text={text} errors={sortErrors(grade.errors).slice(0, 2)} /> : text}
      </p>
    </section>
  );
}

export type UnderlineState = "idle" | "playing" | "ok";

/** "Řekni to takhle": the sentence with an underline that grows while it plays. */
export function TargetBlock(props: {
  target: string;
  /**
   * The other version behind the switch: it shares the grid cell, so the block keeps the height
   * of the longer sentence and nothing below moves when they swap.
   */
  other?: string;
  /** "Moje · Jednoduchá", right in the heading line. */
  switcher?: ReactNode;
  /** The learner has switched on this screen: the sentences swap with motion. */
  swapped?: boolean;
  underline: UnderlineState;
  /** How long the sentence takes to say, for the growing underline (an estimate). */
  speakMs: number;
  playing: boolean;
  onPlay: (() => void) | null;
  children?: ReactNode;
}) {
  return (
    <section className="anim-up [animation-delay:300ms]">
      <div className="flex items-center">
        <p className="cap">Řekni to takhle</p>
        {props.onPlay && (
          <button
            type="button"
            onClick={props.onPlay}
            aria-label={props.playing ? "Zastavit přehrávání" : "Přehrát větu"}
            className="-my-3.5 flex h-11 w-11 items-center justify-center text-accent"
          >
            {props.playing ? <span className="h-3 w-3 rounded-[2px] bg-current" /> : <Icon name="speaker" className="h-5 w-5" />}
          </button>
        )}
        {props.switcher && <div className="ml-auto pl-2">{props.switcher}</div>}
      </div>
      <p className="mt-1 grid font-serif text-[23px] leading-[1.22] text-pretty short:mt-0.5 short:text-[21px] sm:text-[40px] sm:leading-[1.15]">
        <span key={props.target} className={`[grid-area:1/1] ${props.swapped ? "swap-in" : ""}`} aria-live={props.switcher ? "polite" : undefined}>
          <span
            key={props.underline}
            data-testid="target-sentence"
            data-state={props.underline}
            className="kar"
            style={{ "--speak-ms": `${props.speakMs}ms` } as CSSProperties}
          >
            {props.target}
          </span>
        </span>
        {props.other && (
          <span
            key={props.other}
            aria-hidden="true"
            data-testid="target-other"
            className={`pointer-events-none opacity-0 select-none [grid-area:1/1] ${props.swapped ? "swap-out" : ""}`}
          >
            {props.other}
          </span>
        )}
      </p>
      {props.children}
    </section>
  );
}

/** Rough length of a sentence read aloud (the browser voice does not say it in advance). */
export function estimateSpeechMs(text: string, rate = 0.95) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.round((350 + words * 330) / rate);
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
      <p className="text-[13px] font-semibold text-err">
        <span className="font-normal line-through decoration-1">{e.span}</span> → {e.correction}
        <span className="font-normal text-muted">
          {" "}
          · {CATEGORY_CS[e.category]} · {SEVERITY_CS[e.severity]}
        </span>
      </p>
      <p className="mt-0.5 text-sm leading-relaxed">{e.explanation_cs}</p>
    </div>
  );
}

/** "Podrobnosti ›": opens the sheet. */
export function DetailsToggle({ open, onToggle, buttonRef }: { open: boolean; onToggle: () => void; buttonRef?: RefObject<HTMLButtonElement | null> }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onToggle}
      className="anim-up -ml-1 flex min-h-11 items-center gap-0.5 text-left text-[13px] text-muted [animation-delay:300ms]"
    >
      <Icon name="chev" className="h-4 w-4" />
      Podrobnosti
    </button>
  );
}

/** Everything beyond the essentials: each mistake explained, speed, the phrase to remember… */
export function DetailsContent(props: {
  grade: Grade | null;
  item: Item;
  /** Sentences already on the screen (both sides of the switch): never repeated here. */
  onScreen: string[];
  metrics: AttemptMetrics;
  inputMode: "voice" | "text";
}) {
  const { grade, item, metrics, inputMode } = props;
  const shown = (t: string) => props.onScreen.some((o) => o && sameWords(o, t));
  const example = item.reference_answers[0]?.trim() ?? "";
  const errors = grade ? sortErrors(grade.errors) : [];
  const idiomatic = grade?.natural_idiomatic?.trim() ?? "";
  return (
    <div id="feedback-details" className="flex flex-col gap-4">
      {errors.map((e, i) => (
        <ErrorNote key={i} e={e} />
      ))}
      <div>
        <SpeedLine metrics={metrics} item={item} inputMode={inputMode} />
        {metrics.retried && <p className="mt-1 text-[13px] text-muted">Opakovaný pokus: rychlost se do statistik nepočítá.</p>}
      </div>
      {grade && <Tip grade={grade} />}
      {grade?.avoided_hard_part && grade.avoided_note_cs && (
        <div>
          <p className="cap mb-1">Vyhnul ses</p>
          <p className="text-sm leading-relaxed">{grade.avoided_note_cs}</p>
        </div>
      )}
      {idiomatic && !shown(idiomatic) && (
        <div>
          <p className="cap mb-1">Idiomatičtěji</p>
          <p className="font-serif text-lg leading-snug">{idiomatic}</p>
        </div>
      )}
      {example && !shown(example) && (
        <div>
          <p className="cap mb-1">Jak by to řekl kolega · příklad</p>
          <p className="font-serif text-lg leading-snug italic">{example}</p>
        </div>
      )}
    </div>
  );
}

/**
 * A dialog: a sheet from below on a phone, a panel from the right on a computer. Esc, the
 * scrim and the cross close it; focus stays inside (the caller returns it to the trigger).
 */
export function DetailsSheet({ open, onClose, children, actions }: { open: boolean; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const f = [...panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input, [tabindex]:not([tabindex='-1'])")];
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-stretch sm:justify-end">
      <div className="sheet-scrim absolute inset-0 bg-[rgba(27,31,42,.3)]" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="details-title"
        className="sheet-panel pb-safe relative flex max-h-[85dvh] w-full flex-col overflow-y-auto rounded-t-[20px] bg-paper px-6 pt-1.5 sm:max-h-none sm:w-[440px] sm:rounded-none sm:px-9 sm:pt-5"
      >
        <div className="-mr-2.5 flex items-center justify-between">
          <p id="details-title" className="cap">
            Podrobnosti
          </p>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Zavřít podrobnosti" className="flex h-11 w-11 items-center justify-center text-muted">
            <Icon name="x" />
          </button>
        </div>
        <div className="mt-2 flex-1">{children}</div>
        {actions && <div className="mt-5 flex flex-wrap gap-x-6 border-t border-line pt-1.5">{actions}</div>}
      </div>
    </div>
  );
}
