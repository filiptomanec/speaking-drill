"use client";

import type { InputMode, Mode } from "@/lib/config";
import { formatSeconds } from "@/lib/stats";

export type SessionSummary = {
  attempts: number;
  excluded: number;
  passed: number;
  passedOnTime: number;
  newItems: number;
  newPassedOnTime: number;
  medianLatencyMs: number | null;
  medianWpm: number | null;
  medianMsPerRefWord: number | null;
  latencyN: number;
  wpmN: number;
  msPerRefWordN: number;
  toReview: { prompt: string; passed: boolean | null; onTime: boolean | null }[];
  mode: Mode;
  inputMode: InputMode;
};

function Stat({ label, value, n }: { label: string; value: string; n?: number }) {
  return (
    <div className="border-t border-line pt-3">
      <p className="cap">{label}</p>
      <p className="mt-1 font-serif text-[28px] leading-none">{value}</p>
      {n !== undefined && <p className="mt-1 text-xs text-muted">n = {n}</p>}
    </div>
  );
}

export function Summary({ summary: s, onClose, onAgain }: { summary: SessionSummary; onClose: () => void; onAgain: () => void }) {
  const text = s.inputMode === "text";
  return (
    <div className="pt-safe mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-7 pb-10 sm:px-14 sm:pt-12">
      <p className="cap mt-8">Hotovo · {s.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"} · {text ? "psaní" : "mluvení"}</p>
      {/* The headline counts new items only, like the main stat; reviews would flatter it. */}
      <h1 className="mt-2 font-serif text-[40px] leading-tight sm:text-[52px]">
        {s.newItems > 0 ? `${s.newPassedOnTime} z ${s.newItems}` : `${s.passedOnTime} z ${s.attempts}`} správně a včas
      </h1>
      <p className="mt-2 text-sm text-muted">
        {s.newItems > 0 ? "Nové věty" : "Jen opakování"}
        {` · splněno ${s.passed} z ${s.attempts}`}
        {s.newItems > 0 && s.newItems < s.attempts && ` · všechny pokusy: ${s.passedOnTime} z ${s.attempts} správně a včas`}
        {s.excluded > 0 && ` · vyřazeno ${s.excluded}`}
      </p>

      <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
        {s.mode === "quick_answer" ? (
          <Stat
            label={text ? "První klávesa · medián" : "Do prvního slova · medián"}
            value={formatSeconds(s.medianLatencyMs)}
            n={s.latencyN}
          />
        ) : (
          <Stat
            label="Čas na slovo · medián"
            value={formatSeconds(s.medianMsPerRefWord)}
            n={s.msPerRefWordN}
          />
        )}
        {!text && (
          <Stat label="Tempo · medián" value={s.medianWpm != null ? `${Math.round(s.medianWpm)} sl./min` : "–"} n={s.wpmN} />
        )}
      </div>
      <p className="mt-3 text-xs text-muted">Rychlost se počítá jen u splněných odpovědí na nové věty.</p>

      {s.toReview.length > 0 && (
        <div className="mt-10">
          <p className="cap mb-2">Vrátí se příště ({s.toReview.length})</p>
          <ul>
            {s.toReview.map((r, i) => (
              <li key={i} className="flex gap-3 border-b border-line py-3">
                <span className={`mt-0.5 text-sm ${r.passed ? "text-err" : "text-bad"}`}>{r.passed ? "pomalu" : "✗"}</span>
                <span className="font-serif text-lg leading-snug">{r.prompt}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto flex flex-col gap-3 pt-10 sm:flex-row sm:gap-6">
        <button type="button" onClick={onAgain} className="h-14 rounded-full bg-accent px-10 text-base font-semibold text-white">
          Ještě jednu
        </button>
        <button type="button" onClick={onClose} className="h-14 rounded-full border border-ink px-10 text-base font-semibold">
          Zpět na přehled
        </button>
      </div>
    </div>
  );
}
