"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Delta, Icon, type Outcome, RollingNumber, VerdictMark } from "@/components/ink";
import type { InputMode, Mode } from "@/lib/config";
import { formatSeconds } from "@/lib/stats";
import { playCue } from "./sounds";

type Medians = { medianLatencyMs: number | null; medianWpm: number | null; medianMsPerRefWord: number | null };

export type SessionSummary = Medians & {
  attempts: number;
  excluded: number;
  passed: number;
  passedOnTime: number;
  newItems: number;
  newPassedOnTime: number;
  latencyN: number;
  wpmN: number;
  msPerRefWordN: number;
  toReview: { prompt: string; passed: boolean | null; onTime: boolean | null }[];
  /** Each answer in order. */
  marks?: Outcome[];
  /** The previous finished session of the same kind, for the changes. */
  previous?: Medians | null;
  mode: Mode;
  inputMode: InputMode;
  minutes?: number;
};

export const sentences = (n: number) => `${n} ${n === 1 ? "věta" : n >= 2 && n <= 4 ? "věty" : "vět"}`;

function marksLabel(marks: Outcome[]) {
  const n = (k: Outcome) => marks.filter((m) => m === k).length;
  const parts = [`${n("ok")} splněno včas`, `${n("slow")} pomalu`, `${n("fail")} nesplněno`];
  if (n("excluded")) parts.push(`${n("excluded")} vyřazeno`);
  return `Věty po řadě: ${parts.join(", ")}`;
}

function Tile({ label, value, delta }: { label: string; value: string; delta: ReactNode }) {
  return (
    <div className="anim-up border-t border-ink pt-2.5">
      <p className="cap">{label}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 font-serif text-[30px] leading-[1.1]">
        {value}
        {delta}
      </p>
    </div>
  );
}

const diff = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null ? a - b : null);

export function Summary({ summary: s, onClose, onAgain }: { summary: SessionSummary; onClose: () => void; onAgain: () => void }) {
  const text = s.inputMode === "text";
  const [open, setOpen] = useState(false);
  const played = useRef(false);
  useEffect(() => {
    if (played.current) return;
    played.current = true;
    playCue("done");
  }, []);

  const marks = s.marks ?? [];
  const count = marks.length || s.attempts + s.excluded;
  // The headline counts new items only, like the main stat; reviews would flatter it.
  const [good, of] = s.newItems > 0 ? [s.newPassedOnTime, s.newItems] : [s.passedOnTime, s.attempts];
  const prev = s.previous;
  const quick = s.mode === "quick_answer";
  const firstLabel = quick ? (text ? "Do první klávesy" : "Do prvního slova") : "Čas na slovo";
  const firstValue = quick ? s.medianLatencyMs : s.medianMsPerRefWord;
  const firstPrev = quick ? prev?.medianLatencyMs : prev?.medianMsPerRefWord;
  const secs = (ms: number) => formatSeconds(ms, quick ? 1 : 2);

  return (
    <div className="pt-safe mx-auto flex min-h-dvh w-full max-w-[828px] flex-col px-6 pb-8 sm:pt-12">
      <p className="cap anim-up mt-7">
        Hotovo{s.minutes ? ` · ${s.minutes} minut` : ""} · {sentences(count)}
      </p>
      <h1 className="anim-up mt-1.5 font-serif text-[76px] leading-none">
        <RollingNumber value={String(good)} /> z {of}{" "}
        <span className="ml-2.5 align-baseline text-[20px] text-muted">správně a včas</span>
      </h1>

      {marks.length > 0 && (
        <div role="img" aria-label={marksLabel(marks)} className="mt-5 flex flex-wrap gap-1.5">
          {marks.map((m, i) => (
            <VerdictMark key={i} kind={m} size={28} draw fast delayMs={500 + i * 60} />
          ))}
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-5">
        <Tile
          label={firstLabel}
          value={formatSeconds(firstValue, quick ? 1 : 2)}
          delta={<Delta change={diff(firstValue, firstPrev)} lowerIsBetter text={secs} />}
        />
        {!text && (
          <Tile
            label="Tempo"
            value={s.medianWpm != null ? String(Math.round(s.medianWpm)) : "–"}
            delta={<Delta change={diff(s.medianWpm, prev?.medianWpm)} text={(v) => `${Math.round(v)} slov/min`} />}
          />
        )}
      </div>

      <div className="mt-6 border-y border-line">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center justify-between text-left text-[15px]">
          {s.toReview.length > 0 ? (
            <span>
              Vrátí se příště: <b className="font-semibold">{sentences(s.toReview.length)}</b>
            </span>
          ) : (
            <span>Podrobnosti</span>
          )}
          <Icon name="chev" className={`h-5 w-5 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        {open && (
          <div className="pb-3">
            <p className="text-[13px] text-muted">
              {s.newItems > 0 ? "Nové věty" : "Jen opakování"} · splněno {s.passed} z {s.attempts}
              {s.newItems > 0 && s.newItems < s.attempts && ` · všechny pokusy: ${s.passedOnTime} z ${s.attempts} správně a včas`}
              {s.excluded > 0 && ` · vyřazeno ${s.excluded}`}. Rychlost se počítá jen u splněných odpovědí na nové věty.
            </p>
            {s.toReview.length > 0 && (
              <ul className="mt-2">
                {s.toReview.map((r, i) => (
                  <li key={i} className="flex items-start gap-3 border-t border-line py-2.5">
                    <VerdictMark kind={r.passed ? "slow" : "fail"} size={22} />
                    <span className="font-serif text-lg leading-snug">{r.prompt}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-col gap-2.5 pt-8 sm:flex-row sm:gap-4">
        <button type="button" onClick={onAgain} className="h-14 rounded-full bg-accent px-10 text-[17px] font-semibold text-white transition-transform active:scale-[.97] sm:w-60">
          Ještě jednu
        </button>
        <button type="button" onClick={onClose} className="h-14 rounded-full border border-ink px-7 text-base font-semibold">
          Hotovo
        </button>
      </div>
    </div>
  );
}
