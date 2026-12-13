"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Delta, Icon, MainButton } from "@/components/ink";
import {
  type CoachFeedback,
  type MonologuePrompt,
  PREP_MS,
  type SubmitTakeResponse,
  TAKE_LIMITS_MS,
  type TakeMetrics,
  TAKES,
} from "@/lib/monologue";
import { median } from "@/lib/metrics";
import { situationName } from "@/lib/situations";
import type { TranscriptWord } from "@/lib/transcription/types";
import { BottomZone, postJson, SoundToggle, transcribe, usePrimaryKey, ZoneLink } from "./drill";
import { playCue } from "./sounds";
import { speak, stopSpeaking, ttsSupported } from "./tts";
import type { useRecorder } from "./use-recorder";

type Recorder = ReturnType<typeof useRecorder>;

export type RoundStart = { roundId: string; prompt: MonologuePrompt };

type Pending = { take: number; text: string; words: TranscriptWord[]; autoStopped: boolean };

type Phase =
  | { name: "speaking"; loading: boolean }
  | { name: "prep"; endsAt: number }
  | { name: "recording"; take: number; startedAt: number }
  | { name: "processing"; take: number }
  | { name: "empty"; take: number }
  | { name: "error"; take: number; message: string; pending: Pending | null }
  | { name: "between"; take: number; res: SubmitTakeResponse }
  | { name: "result"; res: SubmitTakeResponse };

/** "1:30", "0:07". */
export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const secs = (take: number) => Math.round(TAKE_LIMITS_MS[take - 1] / 1000);

export function MonologueDrill(props: { round: RoundStart; recorder: Recorder; onEnd: () => void; onAgain: () => void }) {
  const { round, recorder } = props;
  const { prompt } = round;
  const { start: startRecorder, stop: stopRecorder, cancel: cancelRecorder } = recorder;
  const [phase, setPhase] = useState<Phase>(() => (ttsSupported() ? { name: "speaking", loading: true } : { name: "prep", endsAt: Date.now() + PREP_MS }));
  const [feedback, setFeedback] = useState<CoachFeedback | null>(null);
  const [metrics, setMetrics] = useState<TakeMetrics[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const goneRef = useRef(false);
  const busyRef = useRef(false);

  // --- the clock: prep countdown and the time left of a take ----------------------------------
  const ticking = phase.name === "prep" || phase.name === "recording";
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [ticking]);

  const startTake = useCallback(
    async (take: number) => {
      if (busyRef.current) return;
      busyRef.current = true;
      stopSpeaking();
      try {
        await startRecorder();
        if (goneRef.current) {
          cancelRecorder();
          return;
        }
        playCue("start");
        setNow(Date.now());
        setPhase({ name: "recording", take, startedAt: Date.now() });
      } catch (e) {
        setPhase({ name: "error", take, message: e instanceof Error ? e.message : "Mikrofon se nepodařilo spustit.", pending: null });
      } finally {
        busyRef.current = false;
      }
    },
    [startRecorder, cancelRecorder],
  );

  // Read the question, then the thinking time.
  useEffect(() => {
    goneRef.current = false;
    if (ttsSupported()) {
      void (async () => {
        await speak(prompt.prompt, undefined, { onStart: () => setPhase((p) => (p.name === "speaking" ? { name: "speaking", loading: false } : p)) });
        if (goneRef.current) return;
        setPhase((p) => (p.name === "speaking" ? { name: "prep", endsAt: Date.now() + PREP_MS } : p));
      })();
    }
    return () => {
      goneRef.current = true;
      stopSpeaking();
      cancelRecorder();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The thinking time runs out: the first take starts on its own.
  useEffect(() => {
    if (phase.name !== "prep") return;
    const t = setTimeout(() => void startTake(1), Math.max(0, phase.endsAt - Date.now()));
    return () => clearTimeout(t);
  }, [phase, startTake]);

  const submit = useCallback(
    async (p: Pending) => {
      setPhase({ name: "processing", take: p.take });
      try {
        const res = await postJson<SubmitTakeResponse>(`/api/monologue/${round.roundId}/takes`, p);
        if (goneRef.current) return;
        setMetrics((m) => {
          const next = m.slice(0, p.take - 1);
          next[p.take - 1] = res.metrics;
          return next;
        });
        if (p.take === 1) setFeedback(res.feedback ?? null);
        if (p.take >= TAKES) {
          playCue("done");
          setPhase({ name: "result", res });
        } else {
          setPhase({ name: "between", take: p.take, res });
        }
      } catch (e) {
        setPhase({ name: "error", take: p.take, message: e instanceof Error ? e.message : String(e), pending: p });
      }
    },
    [round.roundId],
  );

  const finishTake = useCallback(
    async (take: number, autoStopped: boolean) => {
      const rec = await stopRecorder();
      if (!rec) return;
      playCue("stop");
      setPhase({ name: "processing", take });
      try {
        const t = await transcribe(rec.blob, rec.mimeType);
        if (goneRef.current) return;
        if (!t.text.trim()) {
          setPhase({ name: "empty", take });
          return;
        }
        await submit({ take, text: t.text, words: t.words, autoStopped });
      } catch (e) {
        setPhase({ name: "error", take, message: e instanceof Error ? e.message : String(e), pending: null });
      }
    },
    [stopRecorder, submit],
  );

  // The time of a take is the point of the exercise: at zero the recording stops.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const left = phase.startedAt + TAKE_LIMITS_MS[phase.take - 1] - Date.now();
    const t = setTimeout(() => void finishTake(phase.take, true), Math.max(0, left));
    return () => clearTimeout(t);
  }, [phase, finishTake]);

  const retry = () => {
    if (phase.name !== "error" && phase.name !== "empty") return;
    if (phase.name === "error" && phase.pending) void submit(phase.pending);
    else void startTake(phase.take);
  };

  const end = () => {
    goneRef.current = true;
    stopSpeaking();
    cancelRecorder();
    props.onEnd();
  };

  const primary =
    phase.name === "speaking"
      ? () => {
          stopSpeaking();
          setPhase({ name: "prep", endsAt: Date.now() + PREP_MS });
        }
      : phase.name === "prep"
        ? () => void startTake(1)
        : phase.name === "recording"
          ? () => void finishTake(phase.take, false)
          : phase.name === "between"
            ? () => void startTake(phase.take + 1)
            : phase.name === "error" || phase.name === "empty"
              ? retry
              : phase.name === "result"
                ? props.onAgain
                : null;
  usePrimaryKey(primary);

  if (phase.name === "result") {
    return <MonologueResult prompt={prompt} res={phase.res} feedback={feedback} onAgain={props.onAgain} onEnd={end} />;
  }

  const take =
    phase.name === "recording" || phase.name === "processing" || phase.name === "empty" || phase.name === "error"
      ? phase.take
      : phase.name === "between"
        ? phase.take + 1
        : 1;
  const doneTakes = phase.name === "between" ? phase.take : take - 1;

  let body: ReactNode;
  let zone: ReactNode;
  if (phase.name === "speaking" || phase.name === "prep") {
    const left = phase.name === "prep" ? phase.endsAt - now : PREP_MS;
    body = (
      <>
        <Question prompt={prompt} />
        <div className="anim-up mt-8 border-t border-line pt-4">
          <p className="cap">Příprava</p>
          <p className="mt-1 text-[15px] text-muted">Rozmysli si 2–3 body, o čem budeš mluvit. Celé věty si nepřipravuj.</p>
        </div>
      </>
    );
    zone =
      phase.name === "speaking" ? (
        <BottomZone
          word={phase.loading ? "Načítám hlas…" : "Poslouchej…"}
          shape={phase.loading ? "waiting" : "reading"}
          button={<MainButton form="skip" label="Přeskočit čtení" onClick={primary!} />}
        />
      ) : (
        <BottomZone
          word={<span className="tabular-nums">Přemýšlej · {clock(left)}</span>}
          sub={`Pak ${secs(1)} s mluvení. Nahrávání začne samo.`}
          shape="calm"
          button={<MainButton form="record" label="Začít mluvit" onClick={primary!} />}
        />
      );
  } else if (phase.name === "between") {
    body = <Between take={phase.take} res={phase.res} feedback={feedback} metrics={metrics} />;
    const next = phase.take + 1;
    zone = (
      <BottomZone
        word={next === TAKES ? `Naposledy · ${secs(next)} s` : `Pokus ${next} · ${secs(next)} s`}
        sub="Totéž znovu a rychleji. Nic nepřidávej."
        shape="done"
        button={<MainButton form="record" label={`Nahrát pokus ${next}`} onClick={primary!} />}
      />
    );
  } else {
    const left = phase.name === "recording" ? phase.startedAt + TAKE_LIMITS_MS[take - 1] - now : TAKE_LIMITS_MS[take - 1];
    body =
      take === 1 ? (
        <Question prompt={prompt} />
      ) : (
        <Reminder prompt={prompt} feedback={feedback} />
      );
    zone =
      phase.name === "recording" ? (
        <BottomZone
          word={<span className="tabular-nums">Mluv · {clock(left)}</span>}
          sub={left <= 10_000 ? "Dokonči myšlenku." : undefined}
          shape="recording"
          level={recorder.level}
          button={<MainButton form="stop" label="Ukončit nahrávání" onClick={primary!} />}
        />
      ) : phase.name === "processing" ? (
        <BottomZone word={take === 1 || take === TAKES ? "Hodnotím…" : "Počítám…"} shape="waiting" button={<MainButton form="wait" label="Hodnotím" />} />
      ) : phase.name === "empty" ? (
        <BottomZone word="Nic jsem neslyšel" shape="trouble" button={<MainButton form="record" label="Nahrát znovu" onClick={retry} />} />
      ) : (
        <BottomZone
          word={phase.message}
          wordTone="error"
          shape="trouble"
          button={<MainButton form="record" label="Zkusit znovu" onClick={retry} />}
          right={<ZoneLink onClick={end}>Ukončit</ZoneLink>}
        />
      );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <Header take={take} done={doneTakes} onEnd={end} />
      <main className="mx-auto flex w-full max-w-[828px] flex-1 flex-col px-6">
        <div className="flex flex-1 flex-col">{body}</div>
        {zone}
      </main>
    </div>
  );
}

/** End, three dashes for the takes, which take it is. */
function Header({ take, done, onEnd }: { take: number; done: number; onEnd: () => void }) {
  return (
    <div className="pt-safe relative mx-auto w-full max-w-[828px] px-6 sm:pt-5">
      <div className="-mx-2.5 flex h-11 items-center gap-2.5">
        <button type="button" onClick={onEnd} aria-label="Ukončit trénink" className="flex h-11 w-11 flex-none items-center justify-center text-muted">
          <Icon name="x" />
        </button>
        <div className="flex flex-1 gap-1.5" role="img" aria-label={`Pokus ${take} ze ${TAKES}`}>
          {TAKE_LIMITS_MS.map((_, i) => (
            <span key={i} className={`h-[3px] flex-1 rounded-full ${i < done ? "bg-ink" : i === take - 1 ? "bg-accent" : "bg-line-strong"}`} />
          ))}
        </div>
        <span className="min-w-12 text-right text-[13px] text-muted tabular-nums">
          {take} / {TAKES}
        </span>
        <SoundToggle />
      </div>
    </div>
  );
}

function Question({ prompt }: { prompt: MonologuePrompt }) {
  return (
    <div className="anim-up mt-6 sm:mt-16">
      <p className="cap mb-3.5">Třikrát rychleji · {situationName(prompt.situation)}</p>
      <p className="font-serif text-[29px] leading-[1.2] text-pretty sm:text-[46px] sm:leading-[1.1]">{prompt.prompt}</p>
      {prompt.context && <p className="mt-3 font-serif text-base text-muted italic sm:text-xl">{prompt.context}</p>}
    </div>
  );
}

/** Takes 2 and 3: the question small, his own points and the phrases to use. */
function Reminder({ prompt, feedback }: { prompt: MonologuePrompt; feedback: CoachFeedback | null }) {
  return (
    <div className="anim-up mt-5 sm:mt-12">
      <p className="line-clamp-2 text-[13px] leading-[1.35] text-muted sm:text-[15px]">{prompt.prompt}</p>
      {feedback && feedback.points.length > 0 && (
        <div className="mt-5">
          <p className="cap">Tvoje body</p>
          <ol className="mt-1.5 flex flex-col gap-1 font-serif text-[22px] leading-snug sm:text-[28px]">
            {feedback.points.map((p, i) => (
              <li key={i}>
                <span className="mr-2 text-faint tabular-nums">{i + 1}</span>
                {p}
              </li>
            ))}
          </ol>
        </div>
      )}
      {feedback && feedback.phrases.length > 0 && (
        <div className="mt-5">
          <p className="cap">Zkus použít</p>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {feedback.phrases.map((p, i) => (
              <li key={i} className="rounded-full bg-accent-soft px-3 py-1 text-[15px] text-accent-dark">
                {p.phrase}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!feedback && <p className="mt-5 font-serif text-[22px] leading-snug">Řekni totéž co v prvním pokusu, jen rychleji.</p>}
    </div>
  );
}

export const num = (v: number | null | undefined, digits = 0) => (v == null ? "–" : digits ? v.toFixed(digits).replace(".", ",") : String(Math.round(v)));
export const diff = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null ? a - b : null);

/** Tempo, pauses inside a sentence, the run between pauses; with changes against another take. */
function TakeStats({ m, vs }: { m: TakeMetrics; vs?: TakeMetrics }) {
  return (
    <div className="grid grid-cols-3 gap-3.5">
      <Stat
        label="Tempo"
        value={num(m.wordsPerMinute)}
        unit="slov/min"
        delta={vs && <Delta change={diff(m.wordsPerMinute, vs.wordsPerMinute)} text={(v) => String(Math.round(v))} />}
      />
      <Stat
        label="Zaváhání"
        value={num(m.midPausesPer100, 1)}
        unit="na 100 slov"
        delta={vs && <Delta change={diff(m.midPausesPer100, vs.midPausesPer100)} lowerIsBetter text={(v) => num(v, 1)} />}
      />
      <Stat
        label="V kuse"
        value={num(m.meanRunWords, 1)}
        unit="slov bez pauzy"
        delta={vs && <Delta change={diff(m.meanRunWords, vs.meanRunWords)} text={(v) => num(v, 1)} />}
      />
    </div>
  );
}

export function Stat({ label, value, unit, delta }: { label: string; value: string; unit: string; delta?: ReactNode }) {
  return (
    <div className="border-t border-ink pt-2">
      <p className="cap">{label}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 font-serif text-[26px] leading-[1.1] tabular-nums">
        {value}
        {delta}
      </p>
      <p className="text-[12px] text-muted">{unit}</p>
    </div>
  );
}

function Between({ take, res, feedback, metrics }: { take: number; res: SubmitTakeResponse; feedback: CoachFeedback | null; metrics: TakeMetrics[] }) {
  const [showText, setShowText] = useState(false);
  return (
    <div className="anim-up mt-5 flex flex-col gap-5 pb-4 sm:mt-10">
      <div>
        <p className="cap mb-2">
          Pokus {take} · {Math.round(TAKE_LIMITS_MS[take - 1] / 1000)} s
        </p>
        <TakeStats m={res.metrics} vs={take > 1 ? metrics[0] : undefined} />
      </div>

      {take === 1 && feedback && feedback.corrections.length > 0 && (
        <div>
          <p className="cap">Oprav</p>
          <ul className="mt-1">
            {feedback.corrections.map((c, i) => (
              <li key={i} className="border-b border-line py-2">
                <p className="font-serif text-[21px] leading-snug">
                  <span className="text-muted line-through decoration-err decoration-2">{c.span}</span> <span aria-hidden="true">→</span>{" "}
                  <span className="text-ink">{c.correction}</span>
                </p>
                <p className="text-[13px] text-muted">{c.explanation_cs}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {take === 1 && feedback && feedback.phrases.length > 0 && (
        <div>
          <p className="cap">Zkus použít</p>
          <ul className="mt-1">
            {feedback.phrases.map((p, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-2">
                <span className="font-serif text-[21px] leading-snug text-accent-dark">{p.phrase}</span>
                <span className="text-[13px] text-muted">{p.where_cs}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {take > 1 && feedback && feedback.phrases.length > 0 && (
        <PhraseChecks phrases={feedback.phrases.map((p) => p.phrase)} used={res.phrasesUsed ?? []} />
      )}

      {take === 1 && !feedback && (
        <p className="text-[14px] text-muted">
          Rady se tentokrát nepodařilo načíst{res.feedbackError ? ` (${res.feedbackError})` : ""}. Pokračuj: řekni totéž rychleji.
        </p>
      )}

      {take === 1 && feedback && feedback.points.length > 0 && (
        <div>
          <button type="button" aria-expanded={showText} onClick={() => setShowText(!showText)} className="flex min-h-11 items-center gap-2 text-[14px] text-muted">
            <span aria-hidden="true" className={`inline-block transition-transform ${showText ? "rotate-90" : ""}`}>
              ›
            </span>
            Tvoje body
          </button>
          {showText && (
            <ol className="flex flex-col gap-0.5 pl-5 font-serif text-lg leading-snug">
              {feedback.points.map((p, i) => (
                <li key={i}>
                  {i + 1}. {p}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

function PhraseChecks({ phrases, used }: { phrases: string[]; used: boolean[] }) {
  return (
    <div>
      <p className="cap">Fráze</p>
      <ul className="mt-1">
        {phrases.map((p, i) => (
          <li key={i} className="flex items-center gap-2.5 border-b border-line py-1.5">
            {used[i] ? (
              <Icon name="check" className="h-5 w-5 flex-none text-ok" />
            ) : (
              <span aria-hidden="true" className="w-5 flex-none text-center text-faint">
                –
              </span>
            )}
            <span className={`font-serif text-lg leading-snug ${used[i] ? "" : "text-muted"}`}>{p}</span>
            <span className="sr-only">{used[i] ? "použito" : "nepoužito"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MonologueResult(props: { prompt: MonologuePrompt; res: SubmitTakeResponse; feedback: CoachFeedback | null; onAgain: () => void; onEnd: () => void }) {
  const { res, feedback } = props;
  const takes = res.takes ?? [];
  const first = takes.find((t) => t.take === 1)?.metrics;
  const last = takes.find((t) => t.take === TAKES)?.metrics ?? res.metrics;
  const review = res.review;
  const kept = review ? review.points_kept.filter(Boolean).length : null;
  const history = res.history ?? [];
  const earlier = median(history.map((h) => h.firstWpm).filter((v): v is number => v != null));

  return (
    <div className="pt-safe mx-auto flex min-h-dvh w-full max-w-[828px] flex-col px-6 pb-8 sm:pt-12">
      <p className="cap anim-up mt-7">Hotovo · Třikrát rychleji · {situationName(props.prompt.situation)}</p>
      <h1 className="anim-up mt-1.5 flex flex-wrap items-baseline gap-x-3 font-serif text-[64px] leading-none tabular-nums">
        {num(first?.wordsPerMinute)} <span className="text-[32px] text-muted">→</span> {num(last.wordsPerMinute)}
        <span className="text-[20px] text-muted">slov/min</span>
      </h1>
      <p className="anim-up mt-1.5 line-clamp-2 text-[13px] text-muted">{props.prompt.prompt}</p>

      <div className="anim-up mt-6 overflow-x-auto">
        <table className="w-full text-left text-[15px] tabular-nums">
          <thead className="text-[12px] text-muted">
            <tr className="border-b border-ink">
              <th className="py-1.5 font-medium">Pokus</th>
              <th className="py-1.5 font-medium">Tempo</th>
              <th className="py-1.5 font-medium">Zaváhání</th>
              <th className="py-1.5 font-medium">Slov v kuse</th>
            </tr>
          </thead>
          <tbody>
            {takes.map((t) => (
              <tr key={t.take} className="border-b border-line">
                <td className="py-2">
                  {t.take} · {Math.round(TAKE_LIMITS_MS[t.take - 1] / 1000)} s
                </td>
                <td className="py-2">{num(t.metrics.wordsPerMinute)}</td>
                <td className="py-2">{num(t.metrics.midPausesPer100, 1)}</td>
                <td className="py-2">{num(t.metrics.meanRunWords, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1.5 text-xs text-muted">Zaváhání: pauza uprostřed věty, kde jsi hledal slovo (na 100 slov, méně je lépe). V kuse: slov mezi dvěma pauzami.</p>
      </div>

      {review && feedback && (
        <div className="anim-up mt-6 flex flex-col gap-4">
          <div>
            <p className="cap">Obsah</p>
            <p className="mt-1 font-serif text-[22px] leading-snug">
              {kept} z {feedback.points.length} bodů zůstalo
            </p>
            {review.note_cs && <p className="text-[14px] text-muted">{review.note_cs}</p>}
          </div>
          {feedback.phrases.length > 0 && <PhraseChecks phrases={feedback.phrases.map((p) => p.phrase)} used={review.phrases_used} />}
          {feedback.corrections.length > 0 && (
            <div>
              <p className="cap">Opravy</p>
              <ul className="mt-1">
                {feedback.corrections.map((c, i) => {
                  const ok = review.corrections_applied[i];
                  return (
                    <li key={i} className="flex items-baseline gap-2.5 border-b border-line py-1.5">
                      <span className={`w-5 flex-none text-center text-[13px] font-semibold ${ok ? "text-ok" : ok === false ? "text-err" : "text-faint"}`}>
                        {ok ? "✓" : ok === false ? "×" : "–"}
                      </span>
                      <span className="font-serif text-lg leading-snug">{c.correction}</span>
                      <span className="text-[13px] text-muted">{ok ? "už správně" : ok === false ? "zase chyba" : "nezaznělo"}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
      {!review && res.reviewError && <p className="anim-up mt-6 text-[14px] text-muted">Kontrolu obsahu se nepodařilo načíst. Čísla výše platí.</p>}

      <div className="anim-up mt-6 border-t border-line pt-3">
        <p className="cap">První pokus · nové téma</p>
        <p className="mt-1 text-[15px]">
          Dnes <b className="font-semibold tabular-nums">{num(first?.wordsPerMinute)}</b> slov/min
          {earlier != null ? (
            <>
              {" "}
              · medián minulých kol <span className="tabular-nums">{num(earlier)}</span>{" "}
              <Delta change={diff(first?.wordsPerMinute, earlier)} text={(v) => String(Math.round(v))} />
            </>
          ) : (
            " · první kolo, příště bude s čím srovnat"
          )}
        </p>
        <p className="mt-1 text-xs text-muted">Skutečný pokrok je, když je rychlejší první pokus u nového tématu.</p>
      </div>

      <div className="mt-auto flex flex-col gap-2.5 pt-8 sm:flex-row sm:gap-4">
        <button type="button" onClick={props.onAgain} className="h-14 rounded-full bg-accent px-10 text-[17px] font-semibold text-white transition-transform active:scale-[.97] sm:w-60">
          Další téma
        </button>
        <button type="button" onClick={props.onEnd} className="h-14 rounded-full border border-ink px-7 text-base font-semibold">
          Hotovo
        </button>
      </div>
    </div>
  );
}
