"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Delta, Icon, MainButton } from "@/components/ink";
import {
  type FinishResponse,
  MAX_ANSWER_MS,
  MAX_TURNS,
  type PublicScenario,
  type StartConversationResponse,
  type SubmitTurnResponse,
} from "@/lib/conversation";
import { median } from "@/lib/metrics";
import type { TranscriptWord } from "@/lib/transcription/types";
import { BottomZone, postJson, SoundToggle, transcribe, usePrimaryKey, ZoneLink } from "./drill";
import { clock, diff, num, Stat } from "./monologue";
import { playCue } from "./sounds";
import { speak, stopSpeaking, ttsSupported } from "./tts";
import type { useRecorder } from "./use-recorder";

type Recorder = ReturnType<typeof useRecorder>;

type Pending = { turn: number; text: string; words: TranscriptWord[]; recordingOffsetMs: number | null };

type Phase =
  | { name: "speaking"; loading: boolean }
  | { name: "ready" }
  | { name: "recording"; startedAt: number }
  | { name: "processing" }
  | { name: "empty" }
  | { name: "error"; message: string; pending: Pending | null }
  | { name: "closing"; loading: boolean }
  | { name: "finishing" }
  | { name: "finishError"; message: string }
  | { name: "result"; res: FinishResponse };

/** Seconds with one decimal, Czech style: "1,8 s". */
const secs = (ms: number | null | undefined) => (ms == null ? "–" : `${(ms / 1000).toFixed(1).replace(".", ",")} s`);

export function ConversationDrill(props: { start: StartConversationResponse; recorder: Recorder; onEnd: () => void; onAgain: () => void }) {
  const { start, recorder } = props;
  const { scenario, conversationId } = start;
  const { start: startRecorder, stop: stopRecorder, cancel: cancelRecorder } = recorder;
  const [turn, setTurn] = useState(start.turn);
  const [question, setQuestion] = useState(start.question);
  const [answered, setAnswered] = useState(0);
  const [phase, setPhase] = useState<Phase>(() => (ttsSupported() ? { name: "speaking", loading: true } : { name: "ready" }));
  const [now, setNow] = useState(() => Date.now());
  const goneRef = useRef(false);
  const busyRef = useRef(false);
  // performance.now() when the question was heard (or shown): reaction time counts from here.
  const anchorRef = useRef(0);
  const recStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (phase.name !== "recording") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase.name]);

  const startAnswer = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    stopSpeaking();
    try {
      const startedAt = await startRecorder();
      if (goneRef.current) {
        cancelRecorder();
        return;
      }
      // The beep says "speak now": its length is not his reaction.
      anchorRef.current += playCue("start");
      recStartRef.current = startedAt;
      setNow(Date.now());
      setPhase({ name: "recording", startedAt: Date.now() });
    } catch (e) {
      setPhase({ name: "error", message: e instanceof Error ? e.message : "Mikrofon se nepodařilo spustit.", pending: null });
    } finally {
      busyRef.current = false;
    }
  }, [startRecorder, cancelRecorder]);

  /** Reads a line aloud; a question is followed by the recording, as in a real conversation. */
  const say = useCallback(
    async (text: string, kind: "question" | "closing") => {
      const loading = (l: boolean): Phase => (kind === "question" ? { name: "speaking", loading: l } : { name: "closing", loading: l });
      if (ttsSupported()) {
        setPhase(loading(true));
        await speak(text, undefined, { onStart: () => setPhase((p) => (p.name === loading(false).name ? loading(false) : p)) });
        if (goneRef.current) return false;
      }
      anchorRef.current = performance.now();
      return true;
    },
    [],
  );

  const finish = useCallback(async () => {
    setPhase({ name: "finishing" });
    try {
      const res = await postJson<FinishResponse>(`/api/conversations/${conversationId}/finish`);
      if (goneRef.current) return;
      playCue("done");
      setPhase({ name: "result", res });
    } catch (e) {
      setPhase({ name: "finishError", message: e instanceof Error ? e.message : String(e) });
    }
  }, [conversationId]);

  const ask = useCallback(
    async (text: string) => {
      const ok = await say(text, "question");
      if (!ok) return;
      if (ttsSupported()) await startAnswer();
      else setPhase({ name: "ready" });
    },
    [say, startAnswer],
  );

  useEffect(() => {
    goneRef.current = false;
    // The first question is read on open; the phase it sets is the one the state starts in.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ttsSupported()) void ask(start.question);
    else anchorRef.current = performance.now();
    return () => {
      goneRef.current = true;
      stopSpeaking();
      cancelRecorder();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = useCallback(
    async (p: Pending) => {
      setPhase({ name: "processing" });
      try {
        const res = await postJson<SubmitTurnResponse>(`/api/conversations/${conversationId}/turns`, p);
        if (goneRef.current) return;
        setAnswered(p.turn);
        if (res.done) {
          setQuestion(res.message);
          const ok = await say(res.message, "closing");
          if (ok) await finish();
          return;
        }
        setTurn(p.turn + 1);
        setQuestion(res.message);
        await ask(res.message);
      } catch (e) {
        setPhase({ name: "error", message: e instanceof Error ? e.message : String(e), pending: p });
      }
    },
    [conversationId, ask, say, finish],
  );

  const stopAnswer = useCallback(async () => {
    const rec = await stopRecorder();
    if (!rec) return;
    playCue("stop");
    setPhase({ name: "processing" });
    const offset = recStartRef.current != null ? rec.startedAt - anchorRef.current : null;
    try {
      const t = await transcribe(rec.blob, rec.mimeType);
      if (goneRef.current) return;
      if (!t.text.trim()) {
        setPhase({ name: "empty" });
        return;
      }
      await submit({ turn, text: t.text, words: t.words, recordingOffsetMs: offset != null ? Math.round(offset) : null });
    } catch (e) {
      setPhase({ name: "error", message: e instanceof Error ? e.message : String(e), pending: null });
    }
  }, [stopRecorder, submit, turn]);

  // A forgotten recording stops on its own.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const t = setTimeout(() => void stopAnswer(), Math.max(0, phase.startedAt + MAX_ANSWER_MS - Date.now()));
    return () => clearTimeout(t);
  }, [phase, stopAnswer]);

  const retry = () => {
    if (phase.name === "error" && phase.pending) void submit(phase.pending);
    else if (phase.name === "finishError") void finish();
    else void startAnswer();
  };

  const leave = () => {
    goneRef.current = true;
    stopSpeaking();
    cancelRecorder();
    props.onEnd();
  };

  /** The X: with something answered it ends with the evaluation, otherwise it just leaves. */
  const end = () => {
    if (phase.name === "result" || phase.name === "finishing") return leave();
    stopSpeaking();
    cancelRecorder();
    if (answered > 0) void finish();
    else leave();
  };

  const primary =
    phase.name === "speaking"
      ? () => {
          stopSpeaking();
        }
      : phase.name === "ready"
        ? () => void startAnswer()
        : phase.name === "recording"
          ? () => void stopAnswer()
          : phase.name === "error" || phase.name === "empty" || phase.name === "finishError"
            ? retry
            : phase.name === "closing"
              ? () => stopSpeaking()
              : phase.name === "result"
                ? props.onAgain
                : null;
  usePrimaryKey(primary);

  if (phase.name === "result") return <ConversationResult scenario={scenario} res={phase.res} onAgain={props.onAgain} onEnd={leave} />;

  let zone: ReactNode;
  if (phase.name === "speaking") {
    zone = (
      <BottomZone
        word={phase.loading ? "Načítám hlas…" : "Poslouchej…"}
        sub="Pak hned odpovídej. Nahrávání začne samo."
        shape={phase.loading ? "waiting" : "reading"}
        button={<MainButton form="skip" label="Přeskočit čtení" onClick={primary!} />}
      />
    );
  } else if (phase.name === "ready") {
    zone = <BottomZone word="Odpověz" shape="calm" button={<MainButton form="record" label="Odpovědět" onClick={primary!} />} />;
  } else if (phase.name === "recording") {
    const spoke = now - phase.startedAt;
    zone = (
      <BottomZone
        word={<span className="tabular-nums">Mluv · {clock(spoke)}</span>}
        sub={MAX_ANSWER_MS - spoke <= 10_000 ? "Dokonči myšlenku." : undefined}
        shape="recording"
        level={recorder.level}
        button={<MainButton form="stop" label="Hotovo, odpovězeno" onClick={primary!} />}
      />
    );
  } else if (phase.name === "processing") {
    zone = <BottomZone word="Poslouchá…" shape="waiting" button={<MainButton form="wait" label="Čekám na otázku" />} />;
  } else if (phase.name === "closing") {
    zone = <BottomZone word="Poslouchej…" shape={phase.loading ? "waiting" : "reading"} button={<MainButton form="skip" label="Přeskočit čtení" onClick={primary!} />} />;
  } else if (phase.name === "finishing") {
    zone = <BottomZone word="Vyhodnocuji rozhovor…" shape="waiting" button={<MainButton form="wait" label="Vyhodnocuji" />} />;
  } else if (phase.name === "empty") {
    zone = <BottomZone word="Nic jsem neslyšel" shape="trouble" button={<MainButton form="record" label="Nahrát znovu" onClick={retry} />} />;
  } else {
    zone = (
      <BottomZone
        word={phase.message}
        wordTone="error"
        shape="trouble"
        button={<MainButton form="record" label="Zkusit znovu" onClick={retry} />}
        right={<ZoneLink onClick={phase.name === "finishError" ? leave : end}>Ukončit</ZoneLink>}
      />
    );
  }

  const closing = phase.name === "closing" || phase.name === "finishing" || phase.name === "finishError";
  return (
    <div className="flex min-h-dvh flex-col">
      <Header turn={turn} answered={answered} onEnd={end} />
      <main className="mx-auto flex w-full max-w-[828px] flex-1 flex-col px-6">
        <div className="anim-up mt-6 flex flex-1 flex-col sm:mt-16" key={question}>
          <p className="cap mb-1">{scenario.title_cs}</p>
          {turn === 1 && phase.name !== "recording" && !closing && <p className="mb-4 text-[14px] text-muted">{scenario.context_cs}</p>}
          <p className={`mt-2 font-serif text-[29px] leading-[1.2] text-pretty sm:text-[42px] sm:leading-[1.12] ${closing ? "text-muted" : ""}`}>{question}</p>
          {turn === 1 && phase.name === "recording" && <p className="mt-4 text-[13px] text-muted">Odpovídej jako na skutečném hovoru. Stačí 2–4 věty, pak tlačítko.</p>}
        </div>
        {zone}
      </main>
    </div>
  );
}

/** End, one dash per possible answer, which question it is. */
function Header({ turn, answered, onEnd }: { turn: number; answered: number; onEnd: () => void }) {
  return (
    <div className="pt-safe relative mx-auto w-full max-w-[828px] px-6 sm:pt-5">
      <div className="-mx-2.5 flex h-11 items-center gap-2.5">
        <button type="button" onClick={onEnd} aria-label="Ukončit rozhovor" className="flex h-11 w-11 flex-none items-center justify-center text-muted">
          <Icon name="x" />
        </button>
        <div className="flex flex-1 gap-1.5" role="img" aria-label={`Otázka ${turn}, nejvýš ${MAX_TURNS}`}>
          {Array.from({ length: MAX_TURNS }, (_, i) => (
            <span key={i} className={`h-[3px] flex-1 rounded-full ${i < answered ? "bg-ink" : i === turn - 1 ? "bg-accent" : "bg-line-strong"}`} />
          ))}
        </div>
        <span className="min-w-12 text-right text-[13px] text-muted tabular-nums">otázka {turn}</span>
        <SoundToggle />
      </div>
    </div>
  );
}

const ANSWERED_CS = { yes: "odpověděl", partly: "napůl", no: "mimo" } as const;

export function ConversationResult(props: { scenario: PublicScenario; res: FinishResponse; onAgain: () => void; onEnd: () => void }) {
  const { res, scenario } = props;
  const { summary, evaluation } = res;
  const earlier = median(res.history.map((h) => h.medianReactionMs).filter((v): v is number => v != null));
  const earlierWpm = median(res.history.map((h) => h.medianWpm).filter((v): v is number => v != null));
  const earlierMid = median(res.history.map((h) => h.midPausesPer100).filter((v): v is number => v != null));
  const covered = evaluation ? evaluation.goals_covered.filter(Boolean).length : null;

  return (
    <div className="pt-safe mx-auto flex min-h-dvh w-full max-w-[828px] flex-col px-6 pb-8 sm:pt-12">
      <p className="cap anim-up mt-7">Hotovo · Rozhovor · {summary.turns} {summary.turns === 1 ? "odpověď" : summary.turns < 5 ? "odpovědi" : "odpovědí"}</p>
      <h1 className="anim-up mt-1.5 font-serif text-[32px] leading-[1.15] text-pretty sm:text-[44px]">{scenario.title_cs}</h1>
      {evaluation?.summary_cs && <p className="anim-up mt-3 font-serif text-[21px] leading-snug text-pretty">{evaluation.summary_cs}</p>}
      {!evaluation && (
        <p className="anim-up mt-3 text-[14px] text-muted">
          {summary.turns === 0 ? "Žádná odpověď, není co hodnotit." : `Hodnocení se nepodařilo načíst${res.evaluationError ? ` (${res.evaluationError})` : ""}. Čísla níže platí.`}
        </p>
      )}

      {summary.turns > 0 && (
        <div className="anim-up mt-6">
          <div className="grid grid-cols-3 gap-3.5">
            <Stat
              label="Reakce"
              value={secs(summary.medianReactionMs)}
              unit="do prvního slova"
              delta={<Delta change={diff(summary.medianReactionMs, earlier)} lowerIsBetter text={(v) => secs(v)} />}
            />
            <Stat
              label="Tempo"
              value={num(summary.medianWpm)}
              unit="slov/min"
              delta={<Delta change={diff(summary.medianWpm, earlierWpm)} text={(v) => String(Math.round(v))} />}
            />
            <Stat
              label="Zaváhání"
              value={num(summary.midPausesPer100, 1)}
              unit="na 100 slov"
              delta={<Delta change={diff(summary.midPausesPer100, earlierMid)} lowerIsBetter text={(v) => num(v, 1)} />}
            />
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Mediány přes odpovědi{earlier != null ? "; šipka proti minulým rozhovorům" : "; příště bude s čím srovnat"}. Reakce: od konce otázky po tvoje první slovo.
          </p>
        </div>
      )}

      {evaluation && res.goals.length > 0 && (
        <div className="anim-up mt-6">
          <p className="cap">Co se od tebe dozvěděl · {covered} z {res.goals.length}</p>
          <ul className="mt-1">
            {res.goals.map((g, i) => (
              <li key={i} className="flex items-baseline gap-2.5 border-b border-line py-1.5">
                {evaluation.goals_covered[i] ? (
                  <Icon name="check" className="h-5 w-5 flex-none self-center text-ok" />
                ) : (
                  <span aria-hidden="true" className="w-5 flex-none text-center text-faint">
                    –
                  </span>
                )}
                <span className={`text-[15px] ${evaluation.goals_covered[i] ? "" : "text-muted"}`}>{g}</span>
                <span className="sr-only">{evaluation.goals_covered[i] ? "ano" : "ne"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {evaluation && evaluation.fixes.length > 0 && (
        <div className="anim-up mt-6">
          <p className="cap">Řekni příště takhle</p>
          <ul className="mt-1">
            {evaluation.fixes.map((f, i) => (
              <li key={i} className="border-b border-line py-2">
                <p className="text-[14px] text-muted line-through decoration-err decoration-2">{f.said}</p>
                <p className="font-serif text-[21px] leading-snug">{f.better}</p>
                <p className="text-[13px] text-muted">{f.explanation_cs}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {evaluation && evaluation.phrases.length > 0 && (
        <div className="anim-up mt-6">
          <p className="cap">Fráze na příště</p>
          <ul className="mt-1">
            {evaluation.phrases.map((p, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-2">
                <span className="font-serif text-[21px] leading-snug text-accent-dark">{p.phrase}</span>
                <span className="text-[13px] text-muted">{p.use_cs}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {res.turns.length > 0 && <Transcript res={res} />}

      <div className="mt-auto flex flex-col gap-2.5 pt-8 sm:flex-row sm:gap-4">
        <button type="button" onClick={props.onAgain} className="h-14 rounded-full bg-accent px-10 text-[17px] font-semibold text-white transition-transform active:scale-[.97] sm:w-60">
          Další rozhovor
        </button>
        <button type="button" onClick={props.onEnd} className="h-14 rounded-full border border-ink px-7 text-base font-semibold">
          Hotovo
        </button>
      </div>
    </div>
  );
}

/** The whole talk, folded: each question, his answer, and whether it answered what was asked. */
function Transcript({ res }: { res: FinishResponse }) {
  const [open, setOpen] = useState(false);
  const missed = res.evaluation ? res.evaluation.answers.filter((a) => a.answered !== "yes").length : 0;
  return (
    <div className="anim-up mt-6">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 items-center gap-2 text-[14px] text-muted">
        <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>
          ›
        </span>
        Celý rozhovor{missed > 0 ? ` · ${missed}× ne úplně k otázce` : ""}
      </button>
      {open && (
        <ol className="flex flex-col">
          {res.turns.map((t, i) => {
            const a = res.evaluation?.answers[i];
            return (
              <li key={t.n} className="border-b border-line py-2.5">
                <p className="text-[13px] text-muted">{t.question}</p>
                <p className="mt-1 font-serif text-lg leading-snug">{t.answer}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-muted tabular-nums">
                  {a && <span className={a.answered === "yes" ? "text-ok" : a.answered === "no" ? "text-err" : ""}>{ANSWERED_CS[a.answered]}</span>}
                  {a?.note_cs && <span>{a.note_cs}</span>}
                  {t.metrics && <span>reakce {secs(t.metrics.reactionMs)}</span>}
                  {t.metrics?.wordsPerMinute != null && <span>{num(t.metrics.wordsPerMinute)} slov/min</span>}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
