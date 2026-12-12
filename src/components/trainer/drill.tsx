"use client";

import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_MS, MAX_REPEAT_RECORDING_MS, MAX_RESPONSE_CHARS, type InputMode } from "@/lib/config";
import { needsRepeat, sameWords, targetSentence } from "@/lib/grading/target";
import type { SpeechEndEvent } from "@/lib/speech-end";
import type { TranscriptWord } from "@/lib/transcription/types";
import type { AttemptResult, Grade, Item, TypingData } from "@/lib/types";
import { Details, DetailsToggle, MeaningNote, PromptLine, SaidLine, Verdict } from "./feedback";
import { getSettings, updateSettings, useSettings } from "./settings";
import { playCue, wait } from "./sounds";
import { speak, stopSpeaking, ttsSupported } from "./tts";
import type { useRecorder } from "./use-recorder";

type Recorder = ReturnType<typeof useRecorder>;

/** After a correct and natural answer the next item comes on its own after this long. */
export const CLEAN_ADVANCE_MS = 2500;
/** After a repeat that matched. */
export const REPEAT_ADVANCE_MS = 1000;
/** Failed repeats before the drill offers to move on. */
export const MAX_REPEAT_TRIES = 2;

type Phase =
  | { name: "speaking" }
  | { name: "recording" }
  | { name: "typing" }
  | { name: "transcribing"; autoStopped?: boolean }
  | { name: "empty" }
  | { name: "grading"; text: string; autoStopped?: boolean }
  | { name: "feedback"; text: string; result: AttemptResult; autoStopped?: boolean }
  | { name: "error"; message: string; text?: string };

type RepeatState =
  | { name: "idle" }
  /** "Řekni to takhle" is being read aloud before the repeat. */
  | { name: "listening" }
  | { name: "recording" }
  | { name: "checking" }
  | { name: "result"; passed: boolean; said: string }
  | { name: "noSpeech" }
  | { name: "micError" };

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Chyba ${res.status}`);
  return json as T;
}

async function transcribe(blob: Blob, mimeType: string) {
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

function usePrimaryKey(action: (() => void) | null) {
  const ref = useRef(action);
  useEffect(() => {
    ref.current = action;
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
  onNext: () => void;
  onEnd: () => void;
}) {
  const { item, inputMode, recorder, sessionId } = props;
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

  // --- voice: play question / start recording -------------------------------
  const startRecording = useCallback(async () => {
    try {
      const startedAt = await startRecorder();
      // The beep says "speak now". It starts when recording really starts; its length is
      // left out of latency and total time by moving both anchors past it.
      const beepMs = playCue("start");
      anchorRef.current += beepMs;
      shownAtRef.current += beepMs;
      recStartRef.current = startedAt;
      setPhase({ name: "recording" });
    } catch (e) {
      setPhase({ name: "error", message: e instanceof Error ? e.message : "Mikrofon se nepodařilo spustit." });
    }
  }, [startRecorder]);

  useEffect(() => {
    let cancelled = false;
    shownAtRef.current = performance.now();
    anchorRef.current = shownAtRef.current;
    if (inputMode !== "voice") return;
    (async () => {
      if (item.mode === "quick_answer" && ttsSupported()) {
        await speak(item.prompt);
        if (cancelled) return;
      }
      // Latency is measured from the end of the question audio (or from showing the prompt).
      anchorRef.current = performance.now();
      await startRecording();
    })();
    return () => {
      cancelled = true;
      stopSpeaking();
      recorder.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  const submitAttempt = useCallback(
    async (args: { text: string; words?: TranscriptWord[]; typing?: TypingData; elapsedMs?: number; autoStopped?: boolean }) => {
      setPhase({ name: "grading", text: args.text, autoStopped: args.autoStopped });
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
        setPhase({ name: "feedback", text: args.text, result, autoStopped: args.autoStopped });
      } catch (e) {
        setPhase({ name: "error", message: e instanceof Error ? e.message : String(e), text: args.text });
      }
    },
    [inputMode, item.id, sessionId],
  );

  const finishRecording = useCallback(async (opts?: { auto?: boolean }) => {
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
      await submitAttempt({ text: t.text, words: t.words, elapsedMs, autoStopped });
    } catch (e) {
      setPhase({ name: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, [stopRecorder, submitAttempt]);

  // A forgotten recording stops on its own. The answer itself never ends on silence:
  // thinking pauses are what the drill measures.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const t = setTimeout(() => finishRecording({ auto: true }), MAX_RECORDING_MS);
    return () => clearTimeout(t);
  }, [phase.name, finishRecording]);

  const retryItem = useCallback(() => {
    retriedRef.current = true;
    recStartRef.current = null;
    shownAtRef.current = performance.now();
    if (inputMode === "text") {
      setPhase({ name: "typing" });
      return;
    }
    anchorRef.current = performance.now();
    startRecording();
  }, [inputMode, startRecording]);

  const { onNext } = props;
  const skip = useCallback(() => {
    stopSpeaking();
    cancelRecorder();
    onNext();
  }, [onNext, cancelRecorder]);

  return (
    <div className="flex min-h-dvh flex-col">
      <DrillHeader {...props} onEnd={() => { stopSpeaking(); recorder.cancel(); props.onEnd(); }} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 pb-3 sm:px-14 sm:pb-8">
        {phase.name === "feedback" ? (
          <FeedbackView
            item={item}
            text={phase.text}
            result={phase.result}
            autoStopped={!!phase.autoStopped}
            inputMode={inputMode}
            recorder={recorder}
            timeUp={props.timeUp}
            onNext={props.onNext}
            onRetryItem={retryItem}
            onResult={(result) => setPhase({ name: "feedback", text: phase.text, result, autoStopped: phase.autoStopped })}
          />
        ) : (
          <PromptView
            item={item}
            phase={phase}
            inputMode={inputMode}
            level={recorder.level}
            onDone={() => finishRecording()}
            onSkip={skip}
            onSubmitText={(text, typing) => submitAttempt({ text, typing })}
            onRetry={retryItem}
            onNext={props.onNext}
          />
        )}
      </main>
    </div>
  );
}

function AutoStopNote() {
  return (
    <p role="status" className="text-sm text-err">
      Nahrávání se po {Math.round(MAX_RECORDING_MS / 1000)} s zastavilo samo. Příště ho ukonči tlačítkem nebo mezerníkem.
    </p>
  );
}

function SpeakerIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M17 9l5 6M22 9l-5 6" />
      ) : (
        <>
          <path d="M16.5 8.5a5 5 0 0 1 0 7" />
          <path d="M19 6a8.5 8.5 0 0 1 0 12" />
        </>
      )}
    </svg>
  );
}

function SoundToggle() {
  const { sounds } = useSettings();
  return (
    <button
      type="button"
      aria-pressed={sounds}
      aria-label="Zvuky"
      title={sounds ? "Zvuky zapnuté" : "Zvuky vypnuté"}
      onClick={() => updateSettings({ sounds: !sounds })}
      className={`flex min-h-11 min-w-11 items-center justify-center ${sounds ? "text-muted" : "text-faint"}`}
    >
      <SpeakerIcon muted={!sounds} />
    </button>
  );
}

function DrillHeader(props: { index: number; total: number; timeLeft: string; onEnd: () => void }) {
  return (
    <header className="pt-safe mx-auto w-full max-w-6xl px-5 sm:px-14 sm:pt-5">
      <div className="flex items-center gap-6">
        <button type="button" onClick={props.onEnd} className="min-h-11 text-sm text-muted">
          Ukončit
        </button>
        <div className="hidden flex-1 gap-1 sm:flex" aria-hidden="true">
          {Array.from({ length: props.total }, (_, i) => (
            <div key={i} className={`h-[3px] flex-1 ${i < props.index ? "bg-ink" : i === props.index ? "bg-accent" : "bg-line-strong"}`} />
          ))}
        </div>
        <span className="ml-auto text-sm text-muted sm:ml-0">
          {props.index + 1} ze {props.total} · zbývá {props.timeLeft}
        </span>
        <span className="-ml-3 -mr-3">
          <SoundToggle />
        </span>
      </div>
      <div className="mt-2 flex gap-[3px] sm:hidden" aria-hidden="true">
        {Array.from({ length: props.total }, (_, i) => (
          <div key={i} className={`h-[3px] flex-1 ${i < props.index ? "bg-ink" : i === props.index ? "bg-accent" : "bg-line-strong"}`} />
        ))}
      </div>
    </header>
  );
}

const SITUATION_CS: Record<string, string> = {
  standup: "standup",
  planning: "plánování sprintu",
  code_review: "code review",
  incident: "incident",
  tech_decision: "technické rozhodnutí",
  estimate: "odhad",
  disagree: "zdvořilý nesouhlas",
  one_on_one: "1:1",
  design_po: "designér / product owner",
  interview: "pohovor",
  small_talk: "small talk",
};

function PromptView(props: {
  item: Item;
  phase: Phase;
  inputMode: InputMode;
  level: number;
  onDone: () => void;
  onSkip: () => void;
  onSubmitText: (text: string, typing: TypingData) => void;
  onRetry: () => void;
  onNext: () => void;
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

  return (
    <div className="flex flex-1 flex-col pt-10 sm:justify-center sm:px-16 sm:pt-0">
      <p className="cap mb-4 sm:mb-6">
        {item.mode === "translation" ? "Bleskový překlad" : "Rychlá odpověď"} · {SITUATION_CS[item.situation] ?? item.situation} · úroveň{" "}
        {item.level}
      </p>
      <p
        className={`font-serif leading-tight ${
          item.mode === "translation" ? "text-[32px] sm:text-[52px]" : "text-[28px] sm:text-[44px]"
        }`}
      >
        {item.mode === "translation" ? `„${item.prompt}“` : item.prompt}
      </p>
      {item.context && <p className="mt-4 font-serif text-base text-muted italic sm:text-xl">{item.context}</p>}

      {processing && (
        <div className="mt-10 border-t border-line pt-5 sm:mt-14">
          <p className="cap mb-2">{phase.name === "transcribing" ? "Přepisuji…" : "Hodnotím…"}</p>
          {"autoStopped" in phase && phase.autoStopped && <AutoStopNote />}
          {phase.name === "grading" && (
            <p className="font-serif text-xl leading-relaxed sm:text-2xl">{phase.text}</p>
          )}
        </div>
      )}

      {phase.name === "error" && (
        <div className="mt-10 border-t border-line pt-5">
          <p className="text-sm text-bad">{phase.message}</p>
          <div className="mt-4 flex flex-wrap gap-6">
            <button type="button" data-primary onClick={props.onRetry} className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4">
              Zkusit znovu
            </button>
            <button type="button" onClick={props.onNext} className="min-h-11 text-sm text-muted underline underline-offset-4">
              Přeskočit
            </button>
          </div>
        </div>
      )}

      {phase.name === "empty" && (
        <div className="mt-10 border-t border-line pt-5">
          <p className="text-sm">Nic jsem neslyšel. Zkontroluj mikrofon a zkus to znovu.</p>
          <div className="mt-4 flex flex-wrap gap-6">
            <button type="button" data-primary onClick={props.onRetry} className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4">
              Nahrát znovu
            </button>
            <button type="button" onClick={props.onNext} className="min-h-11 text-sm text-muted underline underline-offset-4">
              Přeskočit
            </button>
          </div>
        </div>
      )}

      {(phase.name === "recording" || phase.name === "speaking") && (
        <VoiceControls speaking={phase.name === "speaking"} level={props.level} onDone={props.onDone} onSkip={props.onSkip} />
      )}

      {phase.name === "typing" && <TypingBox mode={item.mode} onSubmit={props.onSubmitText} onSkip={props.onSkip} />}
    </div>
  );
}

function RecordButton({ active, level, onClick, label }: { active: boolean; level: number; onClick: () => void; label: string }) {
  return (
    <div className="relative flex h-[120px] w-[120px] items-center justify-center sm:h-24 sm:w-24">
      <div className="absolute inset-0 rounded-full bg-accent-soft" style={{ transform: `scale(${0.9 + level * 0.35})` }} />
      {active && <div className="pulse-ring absolute inset-0 rounded-full bg-accent-mid" />}
      <div className="absolute inset-4 rounded-full bg-accent-mid sm:hidden" />
      <button
        type="button"
        data-primary
        aria-label={label}
        onClick={onClick}
        className="relative flex h-16 w-16 items-center justify-center rounded-full bg-accent sm:h-[60px] sm:w-[60px]"
      >
        <span className="h-5 w-5 rounded-[4px] bg-white" />
      </button>
    </div>
  );
}

function VoiceControls({ speaking, level, onDone, onSkip }: { speaking: boolean; level: number; onDone: () => void; onSkip: () => void }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (speaking) return;
    const start = Date.now();
    const t = setInterval(() => setSecs(Math.floor((Date.now() - start) / 1000)), 250);
    return () => clearInterval(t);
  }, [speaking]);
  return (
    <div className="mt-auto flex flex-col items-center gap-3 pt-10 sm:mt-16 sm:flex-row sm:gap-6">
      {/* While the question plays, the button cuts it short; recording then starts as usual. */}
      <RecordButton
        active={!speaking}
        level={level}
        onClick={speaking ? stopSpeaking : onDone}
        label={speaking ? "Přeskočit čtení otázky" : "Ukončit nahrávání"}
      />
      <div className="text-center sm:text-left">
        <p className="text-sm sm:text-base">
          {speaking ? "Poslouchej otázku…" : `Poslouchám · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`}
        </p>
        <p className="mt-1 hidden text-[13px] text-muted sm:block">
          {speaking ? "Mezerník přeskočí čtení" : "Mezerník ukončí nahrávání"}
        </p>
      </div>
      <span className="hidden flex-1 sm:block" />
      <button type="button" onClick={onSkip} className="min-h-11 text-sm text-muted underline underline-offset-4">
        Přeskočit
      </button>
    </div>
  );
}

function TypingBox({ mode, onSubmit, onSkip }: { mode: Item["mode"]; onSubmit: (text: string, typing: TypingData) => void; onSkip: () => void }) {
  const [text, setText] = useState("");
  const startRef = useRef(0);
  useEffect(() => {
    startRef.current = performance.now();
  }, []);
  const firstKeyRef = useRef<number | null>(null);
  const keysRef = useRef(0);
  const pasteRef = useRef(0);
  const [pasteWarn, setPasteWarn] = useState(false);

  const submit = () => {
    if (!text.trim()) return;
    onSubmit(text.trim(), {
      firstKeyMs: firstKeyRef.current,
      totalMs: Math.round(performance.now() - startRef.current),
      keystrokes: keysRef.current,
      pasteBlocked: pasteRef.current,
    });
  };

  return (
    <div className="mt-10 flex flex-col gap-3 sm:mt-14">
      <label className="cap" htmlFor="answer">
        Tvoje odpověď anglicky
      </label>
      <textarea
        id="answer"
        autoFocus
        rows={mode === "quick_answer" ? 5 : 3}
        value={text}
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
        className="w-full resize-none border-b border-line-strong bg-transparent font-serif text-xl leading-relaxed outline-none focus:border-accent sm:text-2xl"
      />
      {pasteWarn && <p className="text-xs text-err">Vkládání je vypnuté – piš to sám.</p>}
      <div className="mt-2 flex items-center gap-6">
        <button
          type="button"
          onClick={submit}
          disabled={!text.trim()}
          className="h-14 rounded-full bg-accent px-8 text-base font-semibold text-white disabled:opacity-50"
        >
          Odeslat
        </button>
        <button type="button" onClick={onSkip} className="min-h-11 text-sm text-muted underline underline-offset-4">
          Přeskočit
        </button>
      </div>
    </div>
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
  onResult: (r: AttemptResult) => void;
}) {
  const { item, text, result, inputMode, recorder } = props;
  const cancelRecorder = recorder.cancel;
  // After "Nesouhlasím" the parent swaps in the second opinion, so `result` is always current.
  const grade = result.grade;
  const target = grade ? targetSentence(grade) : "";
  const mustRepeat = !!grade && needsRepeat(grade, result.passed);
  const showTarget = !!target && (mustRepeat || !sameWords(text, target));

  const [repeat, setRepeat] = useState<RepeatState>({ name: "idle" });
  const [tries, setTries] = useState(0);
  const [excluded, setExcluded] = useState(false);
  const [dispute, setDispute] = useState<{ state: "idle" | "loading" | "done" | "error"; message?: string }>({ state: "idle" });
  const [excludeError, setExcludeError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [typed, setTyped] = useState("");
  const [playing, setPlaying] = useState(false);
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
  const onNextRef = useRef(props.onNext);
  useEffect(() => {
    onNextRef.current = props.onNext;
  });

  const done = repeat.name === "result" && repeat.passed;
  const canContinue = excluded || !grade || !mustRepeat || done || tries >= MAX_REPEAT_TRIES || repeat.name === "micError";

  const goNext = useCallback(() => {
    genRef.current++;
    autoRef.current = false;
    stopSpeaking();
    cancelRecorder();
    onNextRef.current();
  }, [cancelRecorder]);

  // --- the repeat -------------------------------------------------------------
  async function startRepeat() {
    const gen = ++genRef.current;
    stopSpeaking();
    setPlaying(false);
    try {
      await recorder.start({
        // The repeat (unlike the answer) ends on its own after a short pause.
        onSpeechEnd: (event) => {
          if (gen === genRef.current) void stopRepeat(event);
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

  async function stopRepeat(event?: SpeechEndEvent) {
    const gen = ++genRef.current;
    const rec = await recorder.stop();
    if (!rec) return;
    playCue("stop");
    if (event === "no_speech") {
      setRepeat({ name: "noSpeech" });
      return;
    }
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
      playCue("repeatOk");
      if (autoRef.current) setAutoNext(REPEAT_ADVANCE_MS);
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
      setPlaying(true);
      await speak(target);
      setPlaying(false);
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
    setPlaying(true);
    await speak(target);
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
      if (!mustRepeat) setAutoNext(CLEAN_ADVANCE_MS);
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
    } catch (e) {
      setExcludeError(`Vyřazení se nepovedlo: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function disagree() {
    turnAside();
    setDispute({ state: "loading" });
    try {
      const r = await postJson<{ grade: Grade; passed: boolean; onTime: boolean }>(`/api/attempts/${result.attemptId}/dispute`);
      // The second opinion replaces the verdict everywhere: on time, the repeat duty, stats.
      props.onResult({ ...result, grade: r.grade, passed: r.passed, onTime: r.onTime });
      setDispute({ state: "done" });
    } catch (e) {
      setDispute({ state: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  async function retryGrading() {
    setRetrying(true);
    try {
      const r = await postJson<{ grade: Grade | null; passed: boolean | null; onTime: boolean | null; gradingError: string | null }>(
        `/api/attempts/${result.attemptId}/grade`,
      );
      props.onResult({ ...result, grade: r.grade, passed: r.passed, onTime: r.onTime, gradingError: r.gradingError });
    } catch (e) {
      // e.g. the daily cap: keep the attempt on screen with the reason.
      props.onResult({ ...result, gradingError: e instanceof Error ? e.message : String(e) });
    } finally {
      setRetrying(false);
    }
  }

  // Space / Enter: the one thing to do next.
  let primary: (() => void) | null = null;
  if (excluded) primary = props.onRetryItem;
  else if (canContinue) primary = goNext;
  else if (inputMode === "voice") {
    if (repeat.name === "recording") primary = () => void stopRepeat();
    else if (repeat.name !== "checking") primary = () => void startRepeat();
  } else primary = () => inputRef.current?.focus();
  usePrimaryKey(primary);

  const detailsToggle = () => {
    if (!detailsOpen) turnAside();
    setDetailsOpen(!detailsOpen);
  };
  const voiceRepeat = grade && showTarget && !excluded && mustRepeat && inputMode === "voice";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 pt-3 sm:gap-6 sm:pt-10">
      <div>
        <PromptLine item={item} />
        <div className="mt-2">
          {grade ? (
            <>
              <Verdict passed={result.passed} onTime={result.onTime} />
              <MeaningNote grade={grade} />
              {dispute.state === "done" && <p className="mt-1 text-[13px] text-muted">Druhý názor (silnější model).</p>}
            </>
          ) : (
          <>
            <p className="font-serif text-2xl">Hodnocení se nepovedlo</p>
            <p className="mt-1 text-sm text-bad">{result.gradingError}</p>
            <button
              type="button"
              onClick={retryGrading}
              disabled={retrying}
              className="mt-3 min-h-11 text-sm font-semibold text-accent underline underline-offset-4"
            >
              {retrying ? "Hodnotím…" : "Zkusit ohodnotit znovu"}
            </button>
          </>
          )}
        </div>
        {props.autoStopped && (
          <div className="mt-2">
            <AutoStopNote />
          </div>
        )}
      </div>

      {excluded && (
        <div className="rounded-lg bg-wash p-3 text-sm">
          Pokus je vyřazený ze statistik.{" "}
          <button type="button" data-primary onClick={props.onRetryItem} className="font-semibold text-accent underline underline-offset-4">
            Nahrát znovu
          </button>
        </div>
      )}

      <SaidLine text={text} grade={grade} typed={inputMode === "text"} />

      {grade && showTarget && !excluded && (
        <section className="border-t border-line pt-2.5 sm:pt-5">
          <p className="cap mb-1">Řekni to takhle</p>
          {/* The play button sits after the last word, so the sentence gets the full width. */}
          <p className="font-serif text-[20px] leading-[1.3] text-ink sm:text-[32px]">
            {target}
            {ttsSupported() && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? "Zastavit přehrávání" : "Přehrát větu"}
                className="relative -my-2 ml-2 inline-flex h-10 w-10 items-center justify-center rounded-full border border-line-strong align-middle text-accent after:absolute after:-inset-1 sm:h-11 sm:w-11"
              >
                {playing ? <span className="h-3 w-3 rounded-[2px] bg-current" /> : <SpeakerIcon />}
              </button>
            )}
          </p>
          {mustRepeat &&
            (inputMode === "voice" ? (
              <VoiceRepeatStatus state={repeat} tries={tries} />
            ) : (
              <TextRepeat
                state={repeat}
                tries={tries}
                typed={typed}
                inputRef={inputRef}
                onType={setTyped}
                onCheck={(said) => void checkRepeat(said)}
                onEmptySubmit={canContinue ? goNext : null}
              />
            ))}
        </section>
      )}

      <Details open={detailsOpen} grade={grade} item={item} target={target} metrics={result.metrics} inputMode={inputMode} />

      <div className="pb-safe mt-auto flex flex-col gap-1">
        <div className="flex items-center gap-x-4 whitespace-nowrap">
          <DetailsToggle open={detailsOpen} onToggle={detailsToggle} />
          <span className="flex-1" />
          {grade && !excluded && (
            <>
              <button
                type="button"
                onClick={disagree}
                disabled={dispute.state === "loading" || dispute.state === "done"}
                className="min-h-11 text-[13px] text-muted disabled:opacity-60"
              >
                {dispute.state === "loading" ? "Posuzuji znovu…" : dispute.state === "done" ? "Posouzeno znovu" : "Nesouhlasím"}
              </button>
              {inputMode === "voice" && (
                <button type="button" onClick={exclude} className="min-h-11 text-[13px] text-muted">
                  Tohle jsem neřekl
                </button>
              )}
            </>
          )}
        </div>
        {dispute.state === "error" && <p className="text-xs text-bad">{dispute.message}</p>}
        {excludeError && <p className="text-xs text-bad">{excludeError}</p>}
        {autoNext !== null && (
          <p role="status" className="text-center text-[13px] text-muted sm:text-right">
            Za chvilku další věta ·{" "}
            <button type="button" className="underline underline-offset-4">
              zůstat
            </button>
          </p>
        )}
        <div className="flex gap-3 sm:justify-end">
          {voiceRepeat && (
            <VoiceRepeatButton
              state={repeat}
              tries={tries}
              primary={!canContinue}
              level={recorder.level}
              onStart={() => void startRepeat()}
              onStop={() => void stopRepeat()}
            />
          )}
          <button
            type="button"
            data-primary
            onClick={goNext}
            disabled={!canContinue}
            className={`h-13 flex-1 rounded-full px-5 text-base font-semibold whitespace-nowrap sm:h-14 sm:flex-none sm:px-8 disabled:border-line-strong disabled:text-faint ${
              canContinue && !excluded ? "border border-ink bg-ink text-white" : "border border-ink text-ink"
            }`}
          >
            {props.timeUp ? "Dokončit session" : "Další věta →"}
          </button>
        </div>
      </div>
    </div>
  );
}

function VoiceRepeatStatus({ state, tries }: { state: RepeatState; tries: number }) {
  const outOfTries = tries >= MAX_REPEAT_TRIES;
  let status: ReactNode = null;
  switch (state.name) {
    case "idle":
      status = "Teď to řekni nahlas.";
      break;
    case "listening":
      status = "Poslouchej…";
      break;
    case "recording":
      status = "Poslouchám… Až domluvíš, nahrávání skončí samo.";
      break;
    case "checking":
      status = "Kontroluji…";
      break;
    case "noSpeech":
      status = <span className="text-err">Nic jsem neslyšel. Zkus to znovu.</span>;
      break;
    case "micError":
      status = <span className="text-err">Mikrofon se nepodařilo spustit. Zkus to znovu, nebo pokračuj dál.</span>;
      break;
    case "result":
      status = (
        <span className={state.passed ? "text-ok" : "text-err"}>
          {state.passed ? "✓ Sedí." : outOfTries ? "Pořád to nesedí – můžeš pokračovat." : "Ještě to nesedí, zkus to znovu."}
          {state.said && !state.passed && <span className="text-muted"> Slyšel jsem: „{state.said}“</span>}
        </span>
      );
      break;
  }
  return (
    <p role="status" className="mt-2.5 text-sm">
      {status}
    </p>
  );
}

function VoiceRepeatButton(props: {
  state: RepeatState;
  tries: number;
  primary: boolean;
  level: number;
  onStart: () => void;
  onStop: () => void;
}) {
  const { state, tries } = props;
  if (state.name === "result" && state.passed) return null;
  return (
    <button
      type="button"
      data-primary={props.primary || undefined}
      onClick={state.name === "recording" ? props.onStop : props.onStart}
      disabled={state.name === "checking"}
      className={`relative h-13 flex-1 overflow-hidden rounded-full px-5 text-base font-semibold whitespace-nowrap sm:h-14 sm:flex-none sm:px-8 disabled:opacity-60 ${
        state.name === "recording" ? "bg-ink text-white" : props.primary ? "bg-accent text-white" : "border border-line-strong text-ink"
      }`}
    >
      {state.name === "recording" && (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-white/15" style={{ width: `${Math.round(props.level * 100)}%` }} />
      )}
      <span className="relative">
        {state.name === "recording"
          ? "Hotovo ■"
          : state.name === "checking"
            ? "Kontroluji…"
            : state.name === "listening"
              ? "Nahrát hned"
              : tries === 0 && state.name === "idle"
                ? "Nahrát"
                : "Zkusit znovu"}
      </span>
    </button>
  );
}

function TextRepeat(props: {
  state: RepeatState;
  tries: number;
  typed: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Enter on an empty field moves on once the learner may continue. */
  onEmptySubmit: (() => void) | null;
  onType: (s: string) => void;
  onCheck: (said: string) => void;
}) {
  const { state, tries, typed, inputRef, onEmptySubmit, onType, onCheck } = props;
  const passed = state.name === "result" && state.passed;
  return (
    <div className="mt-2">
      {!passed && (
        <form
          className="flex gap-3"
          onSubmit={(e) => {
            e.preventDefault();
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
            onChange={(e) => onType(e.target.value)}
            onPaste={(e) => e.preventDefault()}
            autoComplete="off"
            autoCapitalize="sentences"
            spellCheck={false}
            className="h-11 min-w-0 flex-1 border-b border-line-strong bg-transparent font-serif text-lg outline-none focus:border-accent"
            placeholder="Napiš tu větu"
          />
          <button type="submit" disabled={state.name === "checking"} className="h-11 shrink-0 rounded-full bg-accent px-5 font-semibold text-white disabled:opacity-60">
            {state.name === "checking" ? "Kontroluji…" : "Zkontrolovat"}
          </button>
        </form>
      )}
      {state.name === "result" && (
        <p role="status" className={`mt-2 text-sm ${state.passed ? "text-ok" : "text-err"}`}>
          {state.passed ? "✓ Sedí." : tries >= MAX_REPEAT_TRIES ? "Pořád to nesedí – můžeš pokračovat." : "Ještě to nesedí, zkus to znovu."}
          {!state.passed && state.said && <span className="text-muted"> Napsal jsi: „{state.said}“</span>}
        </p>
      )}
    </div>
  );
}
