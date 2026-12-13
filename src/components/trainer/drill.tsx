"use client";

import { createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_RECORDING_MS, MAX_REPEAT_RECORDING_MS, MAX_RESPONSE_CHARS, type InputMode } from "@/lib/config";
import { needsRepeat, sameWords, targetSentence } from "@/lib/grading/target";
import { situationName } from "@/lib/situations";
import { Segmented } from "@/components/segmented";
import type { TranscriptWord } from "@/lib/transcription/types";
import type { AttemptResult, Grade, Item, TypingData } from "@/lib/types";
import { Icon, InkLine, type LineShape, MainButton, type Outcome, outcomeOf, Progress } from "@/components/ink";
import {
  DetailsContent,
  DetailsSheet,
  DetailsToggle,
  estimateSpeechMs,
  MeaningNote,
  PromptLine,
  SaidLine,
  TargetBlock,
  type UnderlineState,
  Verdict,
} from "./feedback";
import { getSettings, type TargetVersion, updateSettings, useSettings } from "./settings";
import { playCue, wait } from "./sounds";
import { preloadSpeech, speak, stopSpeaking, ttsSupported } from "./tts";
import type { useRecorder } from "./use-recorder";

type Recorder = ReturnType<typeof useRecorder>;

/** The shortest wait before the next item comes on its own (after a pass or a matched repeat). */
export const MIN_ADVANCE_MS = 2500;

/**
 * How long the result stays before the next item comes on its own: about the time to read what
 * is on the screen (a learner reads English slower), never less than MIN_ADVANCE_MS.
 */
export function advanceMs(...texts: string[]) {
  const words = Math.max(0, ...texts.map((t) => t.trim().split(/\s+/).filter(Boolean).length));
  return Math.max(MIN_ADVANCE_MS, Math.round((1200 + words * 320) / 100) * 100);
}
/** Failed repeats before the drill offers to move on. */
export const MAX_REPEAT_TRIES = 2;

type Phase =
  | { name: "speaking" }
  | { name: "recording" }
  | { name: "typing" }
  | { name: "transcribing"; autoStopped?: boolean }
  | { name: "empty" }
  | { name: "grading"; text: string; autoStopped?: boolean }
  | {
      name: "feedback";
      text: string;
      result: AttemptResult;
      autoStopped?: boolean;
    }
  | { name: "error"; message: string; text?: string }
  /** The learner went back to look at an earlier sentence: reading and recording were let go. */
  | { name: "held" };

/**
 * For the back control: "idle" – it may go back at once; "recording" – a recording would be
 * thrown away, so it asks first; "busy" – transcribing, grading or checking: locked for a moment.
 */
export type DrillStatus = "idle" | "recording" | "busy";

/** What the review of an earlier sentence shows: its result as it was left. */
export type ReviewRecord = { text: string; result: AttemptResult };

/** False while the drill is hidden behind the review of an earlier sentence: its keys rest. */
const ActiveContext = createContext(true);

type RepeatState =
  | { name: "idle" }
  /** "Řekni to takhle" is being read aloud before the repeat. */
  | { name: "listening" }
  | { name: "recording" }
  | { name: "checking" }
  | { name: "result"; passed: boolean; said: string }
  | { name: "noSpeech" }
  | { name: "micError" };

export async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Chyba ${res.status}`);
  return json as T;
}

export async function transcribe(blob: Blob, mimeType: string) {
  const res = await fetch("/api/transcribe", {
    method: "POST",
    headers: { "Content-Type": mimeType.split(";")[0] || "audio/webm" },
    body: blob,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Přepis selhal (${res.status})`);
  return json as { text: string; words: TranscriptWord[] };
}

// --- Space / Enter: the main action of whatever is on screen ---------------------

function isEditable(t: EventTarget | null) {
  return t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
}

/**
 * Space, or Enter outside a text field, runs the main action. A control reached with the
 * keyboard (Tab) keeps its own Space/Enter; one that was only clicked does not.
 */
function isPrimaryKey(e: KeyboardEvent) {
  if (e.code !== "Space" && e.key !== "Enter") return false;
  if (e.altKey || e.ctrlKey || e.metaKey || isEditable(e.target)) return false;
  const el = e.target instanceof HTMLElement ? e.target : null;
  const control = el?.closest("button, a, [role=radio]");
  if (control && !control.closest("[data-primary]")) {
    let keyboardFocus = true;
    try {
      keyboardFocus = control.matches(":focus-visible");
    } catch {
      /* old engine: keep the control's own key */
    }
    if (keyboardFocus) return false;
  }
  return true;
}

export function usePrimaryKey(action: (() => void) | null) {
  const active = useContext(ActiveContext);
  const current = active ? action : null;
  const ref = useRef(current);
  // At commit, not later: a key pressed right after the screen changed must act on the new screen.
  useLayoutEffect(() => {
    ref.current = current;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !isPrimaryKey(e) || !ref.current) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function Drill(props: {
  item: Item;
  index: number;
  total: number;
  sessionId: string;
  inputMode: InputMode;
  recorder: Recorder;
  timeLeft: string;
  timeUp: boolean;
  /** Results of the sentences so far (progress segments). */
  results?: (Outcome | null)[];
  /** The sentence after this one: its question voice is made ahead of time. */
  nextItem?: Item;
  onOutcome?: (o: Outcome | null) => void;
  onNext: () => void;
  onEnd: () => void;
  /** An earlier sentence is on screen above this one: everything here rests. */
  reviewing?: boolean;
  /** A "Procvičit" set: its topic is shown over the prompt. */
  practiceLabel?: string;
  /** Earlier sentences that can be looked at (their indices). */
  reviewable?: number[];
  onReview?: (index: number) => void;
  /** This sentence's result, for looking back at it later. */
  onRecord?: (rec: ReviewRecord) => void;
}) {
  const { item, inputMode, recorder, sessionId } = props;
  // The server voice is still being made: the screen says so instead of going quiet.
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const onOutcomeRef = useRef(props.onOutcome);
  useEffect(() => {
    onOutcomeRef.current = props.onOutcome;
  });
  const reportOutcome = useCallback((o: Outcome | null) => {
    setOutcome(o);
    onOutcomeRef.current?.(o);
  }, []);
  // useRecorder returns a new object on every render (level meter, clock): hooks depend on
  // its stable functions, or their timers would restart all the time.
  const { start: startRecorder, stop: stopRecorder, cancel: cancelRecorder } = recorder;
  const [phase, setPhase] = useState<Phase>(() =>
    inputMode === "text" ? { name: "typing" } : item.mode === "quick_answer" && ttsSupported() ? { name: "speaking" } : { name: "recording" },
  );
  // Set on mount (see effect below); performance.now() must not run during render.
  const shownAtRef = useRef(0);
  const anchorRef = useRef(0);
  const recStartRef = useRef<number | null>(null);
  // True after "Zkusit znovu" / "Nahrát znovu": the prompt was already seen, so speed won't count.
  const retriedRef = useRef(false);
  // Set while he looks at an earlier sentence (and on unmount): nothing may start recording.
  const heldRef = useRef(false);

  // --- voice: play question / start recording -------------------------------
  const startRecording = useCallback(async () => {
    try {
      const startedAt = await startRecorder();
      if (heldRef.current) {
        cancelRecorder(); // he went back to an earlier sentence meanwhile
        return;
      }
      // The beep says "speak now". It starts when recording really starts; its length is
      // left out of latency and total time by moving both anchors past it.
      const beepMs = playCue("start");
      anchorRef.current += beepMs;
      shownAtRef.current += beepMs;
      recStartRef.current = startedAt;
      setPhase({ name: "recording" });
    } catch (e) {
      setPhase({
        name: "error",
        message: e instanceof Error ? e.message : "Mikrofon se nepodařilo spustit.",
      });
    }
  }, [startRecorder, cancelRecorder]);

  useEffect(() => {
    let cancelled = false;
    shownAtRef.current = performance.now();
    anchorRef.current = shownAtRef.current;
    if (inputMode !== "voice") return;
    const next = props.nextItem;
    const preloadNext = () => {
      if (next?.mode === "quick_answer") preloadSpeech(next.prompt);
    };
    (async () => {
      if (item.mode === "quick_answer" && ttsSupported()) {
        setVoiceLoading(true);
        await speak(item.prompt, undefined, { onStart: () => setVoiceLoading(false) });
        setVoiceLoading(false);
        if (cancelled || heldRef.current) return;
      }
      preloadNext(); // after this question's own voice, so the two don't compete
      // Latency is measured from the end of the question audio (or from showing the prompt).
      anchorRef.current = performance.now();
      await startRecording();
    })();
    return () => {
      cancelled = true;
      heldRef.current = true;
      stopSpeaking();
      recorder.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  const submitAttempt = useCallback(
    async (args: { text: string; words?: TranscriptWord[]; typing?: TypingData; elapsedMs?: number; autoStopped?: boolean }) => {
      setPhase({
        name: "grading",
        text: args.text,
        autoStopped: args.autoStopped,
      });
      try {
        const result = await postJson<AttemptResult>("/api/attempts", {
          sessionId,
          itemId: item.id,
          inputMode,
          responseText: args.text,
          words: args.words ?? null,
          // May be slightly negative when the recorder started faster than the beep lasted.
          recordingOffsetMs: recStartRef.current != null ? Math.round(recStartRef.current - anchorRef.current) : null,
          elapsedMs: args.elapsedMs ?? null,
          typing: args.typing ?? null,
          retried: retriedRef.current,
        });
        setPhase({
          name: "feedback",
          text: args.text,
          result,
          autoStopped: args.autoStopped,
        });
      } catch (e) {
        setPhase({
          name: "error",
          message: e instanceof Error ? e.message : String(e),
          text: args.text,
        });
      }
    },
    [inputMode, item.id, sessionId],
  );

  const finishRecording = useCallback(
    async (opts?: { auto?: boolean }) => {
      const elapsedMs = Math.round(performance.now() - shownAtRef.current);
      const rec = await stopRecorder();
      if (!rec) return;
      playCue("stop");
      const autoStopped = !!opts?.auto;
      setPhase({ name: "transcribing", autoStopped });
      try {
        const t = await transcribe(rec.blob, rec.mimeType);
        if (!t.text.trim()) {
          setPhase({ name: "empty" });
          return;
        }
        await submitAttempt({
          text: t.text,
          words: t.words,
          elapsedMs,
          autoStopped,
        });
      } catch (e) {
        setPhase({
          name: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    },
    [stopRecorder, submitAttempt],
  );

  // A forgotten recording stops on its own. The answer itself never ends on silence:
  // thinking pauses are what the drill measures.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const t = setTimeout(() => finishRecording({ auto: true }), MAX_RECORDING_MS);
    return () => clearTimeout(t);
  }, [phase.name, finishRecording]);

  const retryItem = useCallback(() => {
    reportOutcome(null);
    retriedRef.current = true;
    recStartRef.current = null;
    shownAtRef.current = performance.now();
    if (inputMode === "text") {
      setPhase({ name: "typing" });
      return;
    }
    anchorRef.current = performance.now();
    startRecording();
  }, [inputMode, startRecording, reportOutcome]);

  const { onNext } = props;
  const skip = useCallback(() => {
    stopSpeaking();
    cancelRecorder();
    onNext();
  }, [onNext, cancelRecorder]);

  // --- looking back at earlier sentences ------------------------------------
  const [feedbackStatus, setFeedbackStatus] = useState<DrillStatus>("idle");
  const pauseFeedbackRef = useRef<(() => void) | null>(null);
  const status: DrillStatus =
    phase.name === "feedback"
      ? feedbackStatus
      : phase.name === "recording"
        ? "recording"
        : phase.name === "transcribing" || phase.name === "grading"
          ? "busy"
          : "idle";
  /** The sentence he wants to look at while a recording runs: first he confirms it may go. */
  const [confirmBack, setConfirmBack] = useState<number | null>(null);
  const reviewable = props.reviewable ?? [];
  const previous = reviewable.filter((i) => i < props.index).pop();

  /** Stops what runs on its own; a recording or the question being read are let go. */
  function hold() {
    if (phase.name === "feedback") {
      pauseFeedbackRef.current?.();
      return;
    }
    // He has seen other results meanwhile: this answer's speed won't count.
    retriedRef.current = true;
    if (phase.name === "speaking" || phase.name === "recording") {
      heldRef.current = true;
      stopSpeaking();
      cancelRecorder();
      setVoiceLoading(false);
      setPhase({ name: "held" });
    }
  }
  function goBack(i: number) {
    if (status === "busy") return;
    if (status === "recording") return setConfirmBack(i);
    hold();
    props.onReview?.(i);
  }
  function discardAndGoBack() {
    const i = confirmBack;
    setConfirmBack(null);
    if (i === null) return;
    hold();
    props.onReview?.(i);
  }

  // Back from looking: a question that was let go is read (and recorded) again.
  const reviewing = !!props.reviewing;
  useEffect(() => {
    if (reviewing || phase.name !== "held") return;
    heldRef.current = false;
    recStartRef.current = null;
    shownAtRef.current = performance.now();
    void (async () => {
      if (item.mode === "quick_answer" && ttsSupported()) {
        setPhase({ name: "speaking" });
        setVoiceLoading(true);
        await speak(item.prompt, undefined, { onStart: () => setVoiceLoading(false) });
        setVoiceLoading(false);
        if (heldRef.current) return;
      }
      anchorRef.current = performance.now();
      await startRecording();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewing]);

  // The result of this sentence (after Nesouhlasím the second opinion) for looking back later.
  const onRecordRef = useRef(props.onRecord);
  useEffect(() => {
    onRecordRef.current = props.onRecord;
  });
  useEffect(() => {
    if (phase.name === "feedback") onRecordRef.current?.({ text: phase.text, result: phase.result });
  }, [phase]);

  const confirming = confirmBack !== null && status === "recording";

  return (
    <ActiveContext.Provider value={!reviewing && !confirming}>
      <div className="flex min-h-dvh flex-col" inert={reviewing} aria-hidden={reviewing || undefined}>
        <DrillHeader
          {...props}
          results={props.results ?? []}
          current={outcome}
          onEnd={() => {
            stopSpeaking();
            recorder.cancel();
            props.onEnd();
          }}
          onBack={props.onReview ? (previous === undefined ? null : () => goBack(previous)) : undefined}
          backLocked={status === "busy"}
          pickable={reviewable.filter((i) => i < props.index)}
          onPick={props.onReview ? goBack : undefined}
        >
          {confirming && (
            <div
              role="alertdialog"
              aria-labelledby="back-confirm"
              onKeyDown={(e) => e.key === "Escape" && setConfirmBack(null)}
              className="anim-up absolute inset-x-6 top-full z-20 flex flex-wrap items-center gap-x-4 rounded-[14px] border border-line-strong bg-paper px-4 py-1.5 shadow-[0_6px_20px_rgba(27,31,42,.08)]"
            >
              <p id="back-confirm" className="mr-auto py-2 text-[14px]">
                Nahrávání se zahodí.
              </p>
              <button type="button" onClick={() => setConfirmBack(null)} className="min-h-11 text-[14px] text-muted">
                Nahrávat dál
              </button>
              <button type="button" autoFocus onClick={discardAndGoBack} className="min-h-11 text-[14px] font-semibold text-err">
                Zahodit a vrátit se
              </button>
            </div>
          )}
        </DrillHeader>
        <main className="mx-auto flex w-full max-w-[828px] flex-1 flex-col px-6">
          {phase.name === "feedback" ? (
            <FeedbackView
              key={phase.result.attemptId}
              item={item}
              text={phase.text}
              result={phase.result}
              autoStopped={!!phase.autoStopped}
              inputMode={inputMode}
              recorder={recorder}
              timeUp={props.timeUp}
              onNext={props.onNext}
              onRetryItem={retryItem}
              onOutcome={reportOutcome}
              onStatus={setFeedbackStatus}
              pauseRef={pauseFeedbackRef}
              onResult={(result) =>
                setPhase({
                  name: "feedback",
                  text: phase.text,
                  result,
                  autoStopped: phase.autoStopped,
                })
              }
            />
          ) : (
            <PromptView
              item={item}
              phase={phase}
              voiceLoading={voiceLoading}
              inputMode={inputMode}
              level={recorder.level}
              onDone={() => finishRecording()}
              onSkip={skip}
              onSubmitText={(text, typing) => submitAttempt({ text, typing })}
              onRetry={retryItem}
              practiceLabel={props.practiceLabel}
            />
          )}
        </main>
      </div>
    </ActiveContext.Provider>
  );
}

function AutoStopNote() {
  return (
    <p className="mt-1 text-[13px] text-muted">
      Nahrávání se po {Math.round(MAX_RECORDING_MS / 1000)} s zastavilo samo. Příště ho ukonči tlačítkem nebo mezerníkem.
    </p>
  );
}

export function SoundToggle() {
  const { sounds } = useSettings();
  return (
    <button
      type="button"
      aria-pressed={sounds}
      aria-label="Zvuky"
      title={sounds ? "Zvuky zapnuté" : "Zvuky vypnuté"}
      onClick={() => updateSettings({ sounds: !sounds })}
      className="flex h-11 w-11 flex-none items-center justify-center text-muted"
    >
      <Icon name={sounds ? "speaker" : "mute"} />
    </button>
  );
}

/** One 44 px row: end, progress with each sentence's result, time left, sound. */
export function DrillHeader(props: {
  index: number;
  total: number;
  results: (Outcome | null)[];
  current: Outcome | null;
  timeLeft: string;
  onEnd: () => void;
  /** Back to the previous sentence that can be looked at; null: there is none. */
  onBack?: (() => void) | null;
  /** Transcribing, grading or checking: the back control waits a moment. */
  backLocked?: boolean;
  /** Earlier sentences that can be opened from the progress bar. */
  pickable?: number[];
  onPick?: (i: number) => void;
  /** The earlier sentence on screen, while looking back. */
  viewing?: number | null;
  children?: ReactNode;
}) {
  const backOff = !props.onBack || props.backLocked;
  return (
    <div className="pt-safe relative mx-auto w-full max-w-[828px] px-6 sm:pt-5">
      <div className="-mx-2.5 flex h-11 items-center gap-2.5">
        <div className="flex flex-none">
          <button type="button" onClick={props.onEnd} aria-label="Ukončit trénink" className="flex h-11 w-11 flex-none items-center justify-center text-muted">
            <Icon name="x" />
          </button>
          {props.onBack !== undefined && (
            <button
              type="button"
              onClick={backOff ? undefined : props.onBack!}
              disabled={backOff}
              aria-label="Předchozí věta"
              className="flex h-11 w-11 flex-none items-center justify-center text-muted transition-opacity disabled:opacity-30"
            >
              <Icon name="back" />
            </button>
          )}
        </div>
        <Progress
          done={props.results}
          current={props.current}
          index={props.index}
          total={props.total}
          pickable={props.backLocked ? [] : props.pickable}
          onPick={props.onPick}
          viewing={props.viewing}
        />
        <span className="min-w-9 text-right text-[13px] text-muted tabular-nums" aria-label={`Zbývá ${props.timeLeft}`}>
          {props.timeLeft}
        </span>
        <SoundToggle />
      </div>
      {props.children}
    </div>
  );
}

/**
 * The bottom zone, in the same place on every screen of the drill: one status word, the ink
 * line and the main button. It sticks to the bottom; on a very short screen the middle scrolls.
 */
export function BottomZone(props: {
  word: ReactNode;
  wordTone?: "status" | "error";
  sub?: ReactNode;
  shape?: LineShape;
  level?: number;
  readMs?: number;
  button: ReactNode;
  right?: ReactNode;
  /** Left of the button (the result screen: Podrobnosti); otherwise the Space hint on desktop. */
  left?: ReactNode;
  hideKey?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="pb-safe sticky bottom-0 mt-auto bg-paper pt-3 short:pt-1.5 sm:pb-9">
      <div role="status" className="flex min-h-7 flex-col items-center justify-center text-center">
        <p className={props.wordTone === "error" ? "font-sans text-sm text-err" : "font-serif text-[20px] leading-7 italic"}>{props.word}</p>
        {props.sub && <p className="line-clamp-2 text-[13px] text-muted">{props.sub}</p>}
      </div>
      {props.children}
      {props.shape && <InkLine shape={props.shape} level={props.level} readMs={props.readMs} className="mt-1 mb-3 h-14 short:mt-0 short:mb-1 short:h-8" />}
      <div className="relative flex h-[68px] items-center justify-center">
        {props.left ? (
          <div className="absolute left-0">{props.left}</div>
        ) : (
          !props.hideKey && (
            <span aria-hidden="true" className="absolute left-0 hidden rounded-md border border-line-strong px-2 py-[3px] text-xs text-muted sm:inline">
              mezerník
            </span>
          )
        )}
        {props.button}
        {props.right && <div className="absolute right-0">{props.right}</div>}
      </div>
    </div>
  );
}

export function ZoneLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="min-h-11 text-[13px] text-muted underline underline-offset-4">
      {children}
    </button>
  );
}

function PromptView(props: {
  item: Item;
  phase: Phase;
  inputMode: InputMode;
  level: number;
  onDone: () => void;
  onSkip: () => void;
  onSubmitText: (text: string, typing: TypingData) => void;
  onRetry: () => void;
  voiceLoading?: boolean;
  practiceLabel?: string;
}) {
  const { item, phase } = props;
  const processing = phase.name === "transcribing" || phase.name === "grading";

  usePrimaryKey(
    phase.name === "speaking"
      ? stopSpeaking
      : phase.name === "recording"
        ? props.onDone
        : phase.name === "error" || phase.name === "empty"
          ? props.onRetry
          : null,
  );

  const skipLink = <ZoneLink onClick={props.onSkip}>Přeskočit</ZoneLink>;
  let zone: ReactNode;
  if (props.inputMode === "text") {
    zone = (
      <TypingZone
        mode={item.mode}
        busy={processing}
        error={phase.name === "error" ? phase.message : null}
        onSubmit={props.onSubmitText}
        onRetry={props.onRetry}
        onSkip={props.onSkip}
      />
    );
  } else if (phase.name === "speaking") {
    zone = (
      <BottomZone
        word={props.voiceLoading ? "Načítám hlas…" : "Poslouchej…"}
        shape={props.voiceLoading ? "waiting" : "reading"}
        button={<MainButton form="skip" label="Přeskočit čtení" onClick={stopSpeaking} />}
        right={skipLink}
      />
    );
  } else if (phase.name === "recording") {
    zone = (
      <BottomZone
        word="Mluv"
        shape="recording"
        level={props.level}
        button={<MainButton form="stop" label="Ukončit nahrávání" onClick={props.onDone} />}
        right={skipLink}
      />
    );
  } else if (processing) {
    zone = <BottomZone word="Hodnotím…" shape="waiting" button={<MainButton form="wait" label="Hodnotím" />} />;
  } else if (phase.name === "empty") {
    zone = (
      <BottomZone
        word="Nic jsem neslyšel"
        shape="trouble"
        button={<MainButton form="record" label="Nahrát znovu" onClick={props.onRetry} />}
        right={skipLink}
      />
    );
  } else if (phase.name === "error") {
    zone = (
      <BottomZone
        word={phase.message}
        wordTone="error"
        shape="trouble"
        button={<MainButton form="record" label="Zkusit znovu" onClick={props.onRetry} />}
        right={skipLink}
      />
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      {props.practiceLabel && (
        <div className="mt-2 flex">
          <PracticeChip label={props.practiceLabel} />
        </div>
      )}
      <div className={`anim-up sm:mt-16 ${props.practiceLabel ? "mt-4" : "mt-6"}`}>
        <p className="cap mb-3.5">
          {item.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"} · {situationName(item.situation)}
        </p>
        <p className="font-serif text-[31px] leading-[1.2] text-pretty sm:text-[50px] sm:leading-[1.1]">
          {item.mode === "translation" ? `„${item.prompt}“` : item.prompt}
        </p>
        {item.context && <p className="mt-3 font-serif text-base text-muted italic sm:text-xl">{item.context}</p>}
      </div>
      {zone}
    </div>
  );
}

/**
 * Text answer: a field with a bottom line and a 56 px "send" circle beside it. It stays mounted
 * while the answer is graded (greyed, the waiting line under it), so a failed send keeps the text.
 */
function TypingZone(props: {
  mode: Item["mode"];
  busy: boolean;
  error: string | null;
  onSubmit: (text: string, typing: TypingData) => void;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const { mode, busy, error } = props;
  const [text, setText] = useState("");
  const startRef = useRef(0);
  useEffect(() => {
    startRef.current = performance.now();
  }, []);
  const firstKeyRef = useRef<number | null>(null);
  const keysRef = useRef(0);
  const pasteRef = useRef(0);
  const [pasteWarn, setPasteWarn] = useState(false);
  const locked = busy || !!error;

  const submit = () => {
    if (error) {
      props.onRetry();
      return;
    }
    if (!text.trim() || busy) return;
    props.onSubmit(text.trim(), {
      firstKeyMs: firstKeyRef.current,
      totalMs: Math.round(performance.now() - startRef.current),
      keystrokes: keysRef.current,
      pasteBlocked: pasteRef.current,
    });
  };

  return (
    <div className="pb-safe sticky bottom-0 mt-auto bg-paper pt-3 short:pt-1.5 sm:pb-9">
      <div role="status" className="flex min-h-7 items-center justify-center text-center">
        {error ? <p className="text-sm text-err">{error}</p> : <p className="font-serif text-[20px] leading-7 italic">{busy ? "Hodnotím…" : "Piš"}</p>}
      </div>
      <div className="mt-2 flex items-end gap-4">
        <label className="sr-only" htmlFor="answer">
          Tvoje odpověď anglicky
        </label>
        <textarea
          id="answer"
          autoFocus
          rows={mode === "quick_answer" ? 3 : 2}
          value={text}
          readOnly={locked}
          maxLength={MAX_RESPONSE_CHARS}
          autoCapitalize="sentences"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (firstKeyRef.current == null) firstKeyRef.current = Math.round(performance.now() - startRef.current);
            keysRef.current++;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            pasteRef.current++;
            setPasteWarn(true);
          }}
          onDrop={(e) => e.preventDefault()}
          placeholder="Anglicky…"
          className={`min-w-0 flex-1 resize-none border-b-[1.5px] bg-transparent font-serif text-xl leading-snug outline-none transition-colors placeholder:text-faint ${
            locked ? "border-line-strong text-muted" : "border-ink focus:border-accent"
          }`}
        />
        <MainButton
          size="md"
          form={busy ? "wait" : error ? "record" : text.trim() ? "next" : "off"}
          label={error ? "Zkusit znovu" : "Odeslat"}
          onClick={submit}
        />
      </div>
      {busy && <InkLine shape="waiting" className="mt-2 h-10" />}
      <div className="flex min-h-11 items-center justify-between">
        <p className="text-xs text-err">{pasteWarn ? "Vkládání je vypnuté – piš to sám." : ""}</p>
        {!busy && <ZoneLink onClick={props.onSkip}>Přeskočit</ZoneLink>}
      </div>
    </div>
  );
}

/**
 * "Moje · Jednoduchá": his sentence corrected, or the simple prewritten one (the item's first
 * reference answer). Only when the two differ; after a failed answer his own comes first, after a
 * passed one the simple one, unless he picked one by hand (kept for the next items).
 */
function targetVersions(item: Item, result: AttemptResult, text: string, excluded: boolean, saved: TargetVersion | null) {
  const grade = result.grade;
  const ownTarget = grade ? targetSentence(grade) : "";
  const mustRepeat = !!grade && needsRepeat(grade, result.passed);
  const simple = item.reference_answers[0]?.trim() ?? "";
  const hasSwitch = !!grade && !excluded && !!ownTarget && !!simple && !sameWords(simple, ownTarget);
  const version: TargetVersion = hasSwitch ? (saved ?? (result.passed ? "simple" : "own")) : "own";
  /** The sentence on screen: what is read aloud, underlined and repeated. */
  const target = version === "simple" ? simple : ownTarget;
  const otherTarget = hasSwitch ? (version === "simple" ? ownTarget : simple) : "";
  // A clean answer hides the block (nothing to correct) unless there is a simple version to offer.
  const clean = !!ownTarget && sameWords(text, ownTarget);
  const showTarget = !!ownTarget && (mustRepeat || !clean || hasSwitch);
  return { hasSwitch, version, target, otherTarget, clean, showTarget };
}

function TargetSwitch(props: { version: TargetVersion; locked?: boolean; onChange: (v: TargetVersion) => void }) {
  return (
    <Segmented<TargetVersion>
      label="Verze věty"
      size="xs"
      disabled={props.locked}
      options={[
        { value: "own", label: "Moje" },
        { value: "simple", label: "Jednoduchá" },
      ]}
      value={props.version}
      onChange={(v) => {
        if (props.locked || v === props.version) return;
        props.onChange(v);
      }}
    />
  );
}

function FeedbackView(props: {
  item: Item;
  text: string;
  result: AttemptResult;
  autoStopped: boolean;
  inputMode: InputMode;
  recorder: Recorder;
  timeUp: boolean;
  onNext: () => void;
  onRetryItem: () => void;
  onOutcome: (o: Outcome | null) => void;
  onResult: (r: AttemptResult) => void;
  /** What the back control may do now (see DrillStatus). */
  onStatus?: (s: DrillStatus) => void;
  /** Filled with "stop everything that runs on its own" for the review of earlier sentences. */
  pauseRef?: RefObject<(() => void) | null>;
}) {
  const { item, text, result, inputMode, recorder } = props;
  const cancelRecorder = recorder.cancel;
  // After "Nesouhlasím" the parent swaps in the second opinion, so `result` is always current.
  const grade = result.grade;
  const mustRepeat = !!grade && needsRepeat(grade, result.passed);

  const [repeat, setRepeat] = useState<RepeatState>({ name: "idle" });
  const [tries, setTries] = useState(0);
  const [excluded, setExcluded] = useState(false);

  const { targetVersion: savedVersion } = useSettings();
  const [swapped, setSwapped] = useState(false);
  const { hasSwitch, version, target, otherTarget, clean, showTarget } = targetVersions(item, result, text, excluded, savedVersion);
  const speakMs = estimateSpeechMs(target);
  /** The sentence the last repeat passed against (a switch afterwards does not carry the tick). */
  const [passedFor, setPassedFor] = useState<string | null>(null);
  const [dispute, setDispute] = useState<{
    state: "idle" | "loading" | "done" | "error";
    message?: string;
  }>({ state: "idle" });
  const [excludeError, setExcludeError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [typed, setTyped] = useState("");
  const [playing, setPlaying] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);
  // Voice: start making the target's voice as soon as the grade is here (it takes 2–3 s), so
  // it is ready by the time the verdict tone has played.
  useEffect(() => {
    if (inputMode === "voice" && target) preloadSpeech(target);
  }, [inputMode, target]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** Delay of the pending automatic move to the next item (null: none). */
  const [autoNext, setAutoNext] = useState<number | null>(null);

  // Bumped by every repeat step; results of an older step are then ignored.
  const genRef = useRef(0);
  // Cleared once the learner turns to something else (details, Nesouhlasím…): no more automatic steps.
  const autoRef = useRef(true);
  const triesRef = useRef(0);
  const cueEndsAtRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const onNextRef = useRef(props.onNext);
  useEffect(() => {
    onNextRef.current = props.onNext;
  });

  const done = repeat.name === "result" && repeat.passed;
  const canContinue = excluded || !grade || !mustRepeat || done || tries >= MAX_REPEAT_TRIES || repeat.name === "micError" || !target;

  const goNext = useCallback(() => {
    genRef.current++;
    autoRef.current = false;
    stopSpeaking();
    cancelRecorder();
    onNextRef.current();
  }, [cancelRecorder]);

  // The progress segment of this sentence shows its result (grey once it is struck out).
  const { onOutcome } = props;
  useEffect(() => {
    onOutcome(excluded ? "excluded" : outcomeOf(result.passed, result.onTime));
  }, [excluded, result.passed, result.onTime, onOutcome]);

  // --- the repeat -------------------------------------------------------------
  async function startRepeat() {
    const gen = ++genRef.current;
    stopSpeaking();
    setPlaying(false);
    try {
      await recorder.start({
        // The repeat (unlike the answer) ends on its own after a short pause.
        onSpeechEnd: () => {
          if (gen === genRef.current) void stopRepeat();
        },
      });
    } catch {
      // Without a microphone the repeat cannot happen: say so and let the user go on.
      setRepeat({ name: "micError" });
      return;
    }
    if (gen !== genRef.current) {
      recorder.cancel();
      return;
    }
    playCue("start");
    setRepeat({ name: "recording" });
  }

  async function stopRepeat() {
    const gen = ++genRef.current;
    const rec = await recorder.stop();
    if (!rec) return;
    playCue("stop");
    // Always transcribed, however the recording ended: only the transcript says whether anything
    // was said (the level meter is no judge of that).
    setRepeat({ name: "checking" });
    let said: string | null;
    try {
      said = (await transcribe(rec.blob, rec.mimeType)).text.trim();
    } catch {
      said = null;
    }
    if (gen !== genRef.current) return;
    if (said === "") {
      setRepeat({ name: "noSpeech" });
      return;
    }
    await checkRepeat(said ?? "", gen);
  }

  async function checkRepeat(said: string, gen = ++genRef.current) {
    setRepeat({ name: "checking" });
    let passed = false;
    if (said) {
      try {
        passed = (await postJson<{ passed: boolean }>(`/api/attempts/${result.attemptId}/repeat`, { text: said, target })).passed;
      } catch {
        passed = false;
      }
    }
    if (gen !== genRef.current) return;
    const n = ++triesRef.current;
    setTries(n);
    setRepeat({ name: "result", passed, said });
    if (passed) {
      setPassedFor(target);
      playCue("repeatOk");
      if (autoRef.current) setAutoNext(advanceMs(target));
      return;
    }
    await wait(playCue("fail"));
    // Hands-free: the second try starts on its own as well.
    if (n < MAX_REPEAT_TRIES && inputMode === "voice" && autoRef.current && getSettings().autoRecordRepeat && gen === genRef.current) {
      await wait(400);
      if (gen === genRef.current && autoRef.current) await autoRepeat();
    }
  }

  /** Reads the target aloud (if on), then records the repeat (if on). */
  async function autoRepeat() {
    const gen = genRef.current;
    const settings = getSettings();
    if (settings.autoPlayTarget && ttsSupported()) {
      setRepeat({ name: "listening" });
      await playTarget();
      if (gen !== genRef.current) return; // the learner started the repeat by hand
      if (!autoRef.current) {
        setRepeat({ name: "idle" });
        return;
      }
    }
    if (settings.autoRecordRepeat) await startRepeat();
    else setRepeat({ name: "idle" });
  }

  async function togglePlay() {
    if (playing) {
      stopSpeaking();
      return;
    }
    if (repeat.name === "recording" || repeat.name === "checking") return;
    await playTarget();
  }

  /** Reads the target; until the voice is heard, the screen says it is loading. */
  async function playTarget() {
    setPlaying(true);
    setVoiceLoading(true);
    await speak(target, undefined, { onStart: () => setVoiceLoading(false) });
    setVoiceLoading(false);
    setPlaying(false);
  }

  // Verdict tone, then (voice) the target read aloud and the repeat recorded – or, when the
  // answer was correct and natural, the next item after a moment.
  const hasGrade = !!grade;
  useEffect(() => {
    if (!hasGrade) return;
    let cancelled = false;
    if (cueEndsAtRef.current === null) {
      const cue = !result.passed ? "fail" : result.onTime === false ? "passSlow" : "pass";
      cueEndsAtRef.current = performance.now() + playCue(cue);
    }
    (async () => {
      await wait(Math.max(0, cueEndsAtRef.current! - performance.now()) + 150);
      if (cancelled || !autoRef.current) return;
      if (!mustRepeat) setAutoNext(advanceMs(text, showTarget ? target : ""));
      else if (inputMode === "voice") await autoRepeat();
    })();
    return () => {
      cancelled = true;
    };
    // Once per graded attempt; a changed grade (Nesouhlasím) is the learner's own action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.attemptId, hasGrade]);

  // The automatic move to the next item; any other interaction stops it.
  useEffect(() => {
    if (autoNext === null) return;
    const t = setTimeout(goNext, autoNext);
    const stop = (e: Event) => {
      if (e instanceof KeyboardEvent && isPrimaryKey(e)) return; // the main action handles it
      autoRef.current = false;
      setAutoNext(null);
    };
    window.addEventListener("pointerdown", stop, true);
    window.addEventListener("keydown", stop, true);
    window.addEventListener("wheel", stop, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("keydown", stop, true);
      window.removeEventListener("wheel", stop, true);
    };
  }, [autoNext, goNext]);

  // The repeat recording also stops on its own after a while.
  const stopRef = useRef(stopRepeat);
  useEffect(() => {
    stopRef.current = stopRepeat;
  });
  useEffect(() => {
    if (repeat.name !== "recording") return;
    const t = setTimeout(() => void stopRef.current(), MAX_REPEAT_RECORDING_MS);
    return () => clearTimeout(t);
  }, [repeat.name]);

  /** The learner turned to something else: stop reading, listening and moving on by itself. */
  function turnAside() {
    autoRef.current = false;
    setAutoNext(null);
    stopSpeaking();
    setPlaying(false);
    if (repeat.name === "recording") {
      genRef.current++;
      recorder.cancel();
      setRepeat({ name: "idle" });
    } else if (repeat.name === "listening") {
      // Some engines never report the end of a cancelled utterance: don't wait for it.
      setRepeat({ name: "idle" });
    }
  }

  async function exclude() {
    turnAside();
    setExcludeError(null);
    try {
      await postJson(`/api/attempts/${result.attemptId}/exclude`);
      setExcluded(true);
      setDetailsOpen(false);
    } catch (e) {
      setExcludeError(`Vyřazení se nepovedlo: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function disagree() {
    turnAside();
    setDispute({ state: "loading" });
    try {
      const r = await postJson<{
        grade: Grade;
        passed: boolean;
        onTime: boolean;
      }>(`/api/attempts/${result.attemptId}/dispute`);
      // The second opinion replaces the verdict everywhere: on time, the repeat duty, stats.
      props.onResult({
        ...result,
        grade: r.grade,
        passed: r.passed,
        onTime: r.onTime,
      });
      setDispute({ state: "done" });
      // Back to the screen, where the verdict draws again.
      setDetailsOpen(false);
    } catch (e) {
      setDispute({
        state: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  async function retryGrading() {
    setRetrying(true);
    try {
      const r = await postJson<{
        grade: Grade | null;
        passed: boolean | null;
        onTime: boolean | null;
        gradingError: string | null;
      }>(`/api/attempts/${result.attemptId}/grade`);
      props.onResult({
        ...result,
        grade: r.grade,
        passed: r.passed,
        onTime: r.onTime,
        gradingError: r.gradingError,
      });
    } catch (e) {
      // e.g. the daily cap: keep the attempt on screen with the reason.
      props.onResult({
        ...result,
        gradingError: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRetrying(false);
    }
  }

  // Space / Enter: the one thing to do next.
  let primary: (() => void) | null = null;
  if (detailsOpen)
    primary = null; // the sheet's own buttons; Space must not skip the sentence behind it
  else if (excluded || canContinue) primary = goNext;
  else if (inputMode === "voice") {
    if (repeat.name === "recording") primary = () => void stopRepeat();
    else if (repeat.name !== "checking") primary = () => void startRepeat();
  } else primary = () => inputRef.current?.focus();
  usePrimaryKey(primary);

  const openDetails = () => {
    turnAside();
    setDetailsOpen(true);
  };
  const closeDetails = () => {
    setDetailsOpen(false);
    detailsButtonRef.current?.focus();
  };

  const outOfTries = tries >= MAX_REPEAT_TRIES;
  const nextLabel = props.timeUp ? "Dokončit session" : "Další věta";
  const ringMs = autoNext;
  const next = (ring = true) => (
    <MainButton form="next" label={nextLabel} onClick={goNext} ringMs={ring ? ringMs : null} ringKey={`${result.attemptId}-${autoNext}`} />
  );

  // One line shape, one word, one form of the main button (spec § 5.2).
  let zone: {
    word: ReactNode;
    tone?: "status" | "error";
    sub?: ReactNode;
    shape: LineShape;
    readMs?: number;
    button: ReactNode;
    right?: ReactNode;
  };
  if (excluded) {
    zone = {
      word: "",
      shape: "calm",
      button: next(false),
      right: <ZoneLink onClick={props.onRetryItem}>Nahrát znovu</ZoneLink>,
    };
  } else if (!grade) {
    zone = {
      word: retrying ? "Hodnotím…" : "Hodnocení selhalo",
      shape: retrying ? "waiting" : "trouble",
      button: retrying ? <MainButton form="wait" label="Hodnotím" /> : next(false),
      right: retrying ? undefined : <ZoneLink onClick={retryGrading}>Zkusit znovu</ZoneLink>,
    };
  } else if (!mustRepeat || !target) {
    zone = {
      word: result.passed ? "Sedí" : "",
      shape: result.passed ? "done" : "calm",
      button: next(),
    };
  } else if (inputMode === "text") {
    const passedRepeat = repeat.name === "result" && repeat.passed;
    zone =
      repeat.name === "checking"
        ? {
            word: "Kontroluji…",
            shape: "waiting",
            button: <MainButton form="wait" label="Kontroluji" />,
          }
        : passedRepeat
          ? { word: "Sedí", shape: "done", button: next() }
          : repeat.name === "result" && outOfTries
            ? {
                word: "Jdeme dál",
                shape: "calm",
                sub: repeat.said ? `Napsal jsi: „${repeat.said}“` : undefined,
                button: next(false),
              }
            : repeat.name === "result"
              ? {
                  word: "Ještě jednou",
                  shape: "trouble",
                  sub: repeat.said ? `Napsal jsi: „${repeat.said}“` : undefined,
                  button: <MainButton form="off" label={nextLabel} />,
                }
              : {
                  word: "Teď ty",
                  shape: "calm",
                  button: <MainButton form="off" label={nextLabel} />,
                };
  } else {
    const retry = <ZoneLink onClick={() => void startRepeat()}>Zkusit znovu</ZoneLink>;
    switch (repeat.name) {
      case "listening":
        zone = {
          word: voiceLoading ? "Načítám hlas…" : "Poslouchej…",
          shape: voiceLoading ? "waiting" : "reading",
          readMs: speakMs,
          button: <MainButton form="skip" label="Nahrát hned" onClick={() => void startRepeat()} />,
        };
        break;
      case "recording":
        zone = {
          word: "Teď ty",
          shape: "recording",
          button: <MainButton form="stop" label="Ukončit nahrávání" onClick={() => void stopRepeat()} />,
        };
        break;
      case "checking":
        zone = {
          word: "Kontroluji…",
          shape: "waiting",
          button: <MainButton form="wait" label="Kontroluji" />,
        };
        break;
      case "result":
        if (repeat.passed) zone = { word: "Sedí", shape: "done", button: next() };
        else if (outOfTries)
          zone = {
            word: "Jdeme dál",
            shape: "calm",
            sub: repeat.said ? `Slyšel jsem: „${repeat.said}“` : undefined,
            button: next(false),
            right: retry,
          };
        else
          zone = {
            word: "Ještě jednou",
            shape: "trouble",
            sub: repeat.said ? `Slyšel jsem: „${repeat.said}“` : undefined,
            button: <MainButton form="record" label="Zkusit znovu" onClick={() => void startRepeat()} />,
          };
        break;
      case "noSpeech":
        zone = {
          word: "Nic jsem neslyšel",
          shape: "trouble",
          button: <MainButton form="record" label="Zkusit znovu" onClick={() => void startRepeat()} />,
          // Never a dead end: an empty transcript counts no try, so offer the way on as well.
          right: <ZoneLink onClick={goNext}>{props.timeUp ? "Dokončit" : "Přeskočit"}</ZoneLink>,
        };
        break;
      case "micError":
        zone = {
          word: "Mikrofon nejede",
          shape: "trouble",
          button: next(false),
          right: retry,
        };
        break;
      default:
        zone = {
          word: "Teď ty",
          shape: "calm",
          button: <MainButton form="record" label={tries ? "Zkusit znovu" : "Nahrát"} onClick={() => void startRepeat()} />,
        };
    }
  }

  // Green once repeated, and for a clean answer while his own sentence is the one shown.
  const underline: UnderlineState =
    (done && passedFor === target) || (clean && result.passed && version === "own") ? "ok" : playing && !voiceLoading ? "playing" : "idle";
  const locked = repeat.name === "recording" || repeat.name === "checking";
  const status: DrillStatus =
    repeat.name === "recording" ? "recording" : repeat.name === "checking" || retrying || dispute.state === "loading" ? "busy" : "idle";
  const { onStatus, pauseRef } = props;
  useEffect(() => onStatus?.(status), [status, onStatus]);
  const turnAsideRef = useRef(turnAside);
  useLayoutEffect(() => {
    turnAsideRef.current = turnAside;
    if (pauseRef) pauseRef.current = () => turnAsideRef.current();
  });
  const switcher = hasSwitch ? (
    <TargetSwitch
      version={version}
      locked={locked}
      onChange={(v) => {
        turnAside(); // stops the voice and the automatic move on
        if (repeat.name === "result" && !repeat.passed) setRepeat({ name: "idle" });
        setSwapped(true);
        updateSettings({ targetVersion: v });
      }}
    />
  ) : null;

  return (
    <div className="flex flex-1 flex-col">
      <div className="mt-2 sm:mt-6">
        <PromptLine item={item} />
      </div>
      <div className="mt-2.5 short:mt-1.5 sm:mt-5">
        {grade ? (
          <div key={`${result.passed}-${result.onTime}-${excluded}`}>
            <Verdict passed={result.passed} onTime={result.onTime} excluded={excluded} />
            {!excluded && <MeaningNote grade={grade} />}
            {dispute.state === "done" && <p className="mt-0.5 text-[13px] text-muted">Druhý názor (silnější model).</p>}
          </div>
        ) : (
          <div>
            <p className="font-serif text-[24px] leading-[1.1]">Hodnocení se nepovedlo</p>
            <p className="mt-1 text-sm text-bad">{result.gradingError}</p>
          </div>
        )}
        {props.autoStopped && <AutoStopNote />}
      </div>

      <div className="mt-3 short:mt-2 sm:mt-6">
        <SaidLine text={text} grade={grade} typed={inputMode === "text"} />
      </div>

      {grade && showTarget && !excluded && (
        <div className="mt-3 short:mt-2 sm:mt-6">
          <TargetBlock
            target={target}
            other={otherTarget}
            switcher={switcher}
            swapped={swapped}
            underline={underline}
            speakMs={speakMs}
            playing={playing}
            onPlay={ttsSupported() ? () => void togglePlay() : null}
          >
            {mustRepeat && inputMode === "text" && (
              <TextRepeat
                state={repeat}
                typed={typed}
                inputRef={inputRef}
                onType={setTyped}
                onCheck={(said) => void checkRepeat(said)}
                onEmptySubmit={canContinue ? goNext : null}
              />
            )}
          </TargetBlock>
        </div>
      )}

      <BottomZone
        word={zone.word}
        wordTone={zone.tone}
        sub={zone.sub}
        shape={zone.shape}
        level={recorder.level}
        readMs={zone.readMs}
        button={zone.button}
        right={zone.right}
        left={grade && !excluded ? <DetailsToggle open={detailsOpen} onToggle={openDetails} buttonRef={detailsButtonRef} /> : undefined}
      />

      <DetailsSheet
        open={detailsOpen}
        onClose={closeDetails}
        actions={
          grade && !excluded ? (
            <>
              <button
                type="button"
                onClick={disagree}
                disabled={dispute.state === "loading" || dispute.state === "done"}
                className="min-h-11 text-[13px] text-muted underline underline-offset-4 disabled:no-underline"
              >
                {dispute.state === "loading" ? "Posuzuji znovu…" : dispute.state === "done" ? "Posouzeno znovu" : "Nesouhlasím"}
              </button>
              {inputMode === "voice" && (
                <button type="button" onClick={exclude} className="min-h-11 text-[13px] text-muted underline underline-offset-4">
                  Tohle jsem neřekl
                </button>
              )}
              {dispute.state === "error" && <p className="w-full pb-2 text-xs text-bad">{dispute.message}</p>}
              {excludeError && <p className="w-full pb-2 text-xs text-bad">{excludeError}</p>}
            </>
          ) : null
        }
      >
        <DetailsContent
          grade={grade}
          item={item}
          onScreen={showTarget && !excluded ? [target, otherTarget] : []}
          metrics={result.metrics}
          inputMode={inputMode}
        />
      </DetailsSheet>
    </div>
  );
}

/** Text repeat: the same field as the answer, under the target sentence; Enter checks it. */
function TextRepeat(props: {
  state: RepeatState;
  typed: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Enter on an empty field moves on once the learner may continue. */
  onEmptySubmit: (() => void) | null;
  onType: (s: string) => void;
  onCheck: (said: string) => void;
}) {
  const { state, typed, inputRef, onEmptySubmit, onType, onCheck } = props;
  const passed = state.name === "result" && state.passed;
  return (
    <form
      className="mt-3 flex items-end gap-3 short:mt-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (passed) return onEmptySubmit?.();
        if (typed.trim()) onCheck(typed.trim());
        else onEmptySubmit?.();
      }}
    >
      <label htmlFor="repeat" className="sr-only">
        Napiš tu větu
      </label>
      <input
        id="repeat"
        ref={inputRef}
        autoFocus
        value={typed}
        readOnly={passed || state.name === "checking"}
        onChange={(e) => onType(e.target.value)}
        onPaste={(e) => e.preventDefault()}
        autoComplete="off"
        autoCapitalize="sentences"
        spellCheck={false}
        className={`h-11 min-w-0 flex-1 border-b-[1.5px] bg-transparent font-serif text-xl outline-none transition-colors placeholder:text-faint ${
          passed ? "border-ok text-ok" : "border-ink focus:border-accent"
        }`}
        placeholder="Napiš tu větu"
      />
      {!passed && (
        <button
          type="submit"
          aria-label="Zkontrolovat"
          disabled={state.name === "checking"}
          className="flex h-11 w-11 flex-none items-center justify-center rounded-full border-[1.5px] border-ink text-ink disabled:border-line-strong disabled:text-muted"
        >
          <Icon name="check" className="h-5 w-5" />
        </button>
      )}
    </form>
  );
}

/**
 * An earlier sentence of this session, only to read: the result as it was left (verdict, his
 * sentence with the strikes, the target with Moje · Jednoduchá, the voice, Podrobnosti). Nothing
 * is recorded, repeated or graded here and nothing goes to the server. One main button goes back
 * to the current sentence.
 */
export function ReviewView(props: {
  item: Item;
  record: ReviewRecord;
  /** The sentence on screen and the current one of the session. */
  viewing: number;
  index: number;
  total: number;
  results: (Outcome | null)[];
  inputMode: InputMode;
  timeLeft: string;
  reviewable: number[];
  onPick: (i: number) => void;
  onReturn: () => void;
  onEnd: () => void;
}) {
  const { item, record, viewing, index } = props;
  const { result, text } = record;
  const grade = result.grade;
  const excluded = props.results[viewing] === "excluded";
  const { targetVersion: savedVersion } = useSettings();
  const [swapped, setSwapped] = useState(false);
  const { hasSwitch, version, target, otherTarget, clean, showTarget } = targetVersions(item, result, text, excluded, savedVersion);
  const [playing, setPlaying] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLParagraphElement>(null);

  // A screen reader hears where it is; the voice stops when he leaves.
  useEffect(() => {
    titleRef.current?.focus();
    return () => stopSpeaking();
  }, []);

  async function togglePlay() {
    if (playing) return stopSpeaking();
    setPlaying(true);
    await speak(target);
    setPlaying(false);
  }

  const earlier = props.reviewable.filter((i) => i < viewing).pop();
  const later = props.reviewable.find((i) => i > viewing && i < index);
  usePrimaryKey(detailsOpen ? null : props.onReturn);

  return (
    <div className="fixed inset-0 z-[55] overflow-y-auto bg-paper">
      <div className="flex min-h-dvh flex-col">
        <DrillHeader
          index={index}
          total={props.total}
          results={props.results}
          current={props.results[index] ?? null}
          timeLeft={props.timeLeft}
          onEnd={props.onEnd}
          onBack={earlier === undefined ? null : () => props.onPick(earlier)}
          pickable={props.reviewable.filter((i) => i < index)}
          onPick={props.onPick}
          viewing={viewing}
        />
        <main className="mx-auto flex w-full max-w-[828px] flex-1 flex-col px-6">
          <p ref={titleRef} tabIndex={-1} className="cap mt-2 text-accent outline-none sm:mt-6">
            Věta {viewing + 1} z {props.total} · prohlížíš
          </p>
          <div className="mt-1.5">
            <PromptLine item={item} />
            {item.context && <p className="mt-0.5 font-serif text-[13px] text-muted italic sm:text-[15px]">{item.context}</p>}
          </div>
          <div className="mt-2.5 short:mt-1.5 sm:mt-5">
            {grade ? (
              <>
                <Verdict passed={result.passed} onTime={result.onTime} excluded={excluded} />
                {!excluded && <MeaningNote grade={grade} />}
              </>
            ) : (
              <p className="font-serif text-[24px] leading-[1.1]">Hodnocení se nepovedlo</p>
            )}
          </div>
          <div className="mt-3 short:mt-2 sm:mt-6">
            <SaidLine text={text} grade={grade} typed={props.inputMode === "text"} />
          </div>
          {grade && showTarget && !excluded && (
            <div className="mt-3 short:mt-2 sm:mt-6">
              <TargetBlock
                target={target}
                other={otherTarget}
                swapped={swapped}
                switcher={
                  hasSwitch ? (
                    <TargetSwitch
                      version={version}
                      onChange={(v) => {
                        stopSpeaking();
                        setSwapped(true);
                        updateSettings({ targetVersion: v });
                      }}
                    />
                  ) : null
                }
                underline={clean && result.passed && version === "own" ? "ok" : playing ? "playing" : "idle"}
                speakMs={estimateSpeechMs(target)}
                playing={playing}
                onPlay={ttsSupported() ? () => void togglePlay() : null}
              />
            </div>
          )}
          <BottomZone
            word={`Zpět na větu ${index + 1}`}
            shape="calm"
            button={<MainButton form="next" label={`Zpět na větu ${index + 1}`} onClick={props.onReturn} />}
            right={later !== undefined ? <ZoneLink onClick={() => props.onPick(later)}>Následující</ZoneLink> : undefined}
            left={
              grade && !excluded ? (
                <DetailsToggle open={detailsOpen} onToggle={() => (stopSpeaking(), setDetailsOpen(true))} buttonRef={detailsButtonRef} />
              ) : undefined
            }
          />
        </main>
      </div>
      <DetailsSheet
        open={detailsOpen}
        onClose={() => {
          setDetailsOpen(false);
          detailsButtonRef.current?.focus();
        }}
      >
        <DetailsContent
          grade={grade}
          item={item}
          onScreen={showTarget && !excluded ? [target, otherTarget] : []}
          metrics={result.metrics}
          inputMode={props.inputMode}
        />
      </DetailsSheet>
    </div>
  );
}

/** "Procvičuješ: by × until" – a practice set's topic. */
export function PracticeChip({ label }: { label: string }) {
  return (
    <span className="anim-up inline-flex max-w-full self-start rounded-xl bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent">
      <span className="truncate">Procvičuješ: {label}</span>
    </span>
  );
}
