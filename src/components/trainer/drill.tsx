"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_MS, MAX_REPEAT_RECORDING_MS, MAX_RESPONSE_CHARS, type InputMode } from "@/lib/config";
import type { TranscriptWord } from "@/lib/transcription/types";
import type { AttemptResult, Grade, Item, TypingData } from "@/lib/types";
import { GradeAside, GradeBody, repeatTarget, SpeedLine, Verdict } from "./feedback";
import { speak, stopSpeaking, ttsSupported } from "./tts";
import type { useRecorder } from "./use-recorder";

type Recorder = ReturnType<typeof useRecorder>;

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
  | { name: "recording" }
  | { name: "checking" }
  | { name: "result"; passed: boolean; said: string; tries: number }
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
      recStartRef.current = await recorder.start();
      setPhase({ name: "recording" });
    } catch (e) {
      setPhase({ name: "error", message: e instanceof Error ? e.message : "Mikrofon se nepodařilo spustit." });
    }
  }, [recorder]);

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
          recordingOffsetMs:
            recStartRef.current != null ? Math.max(0, Math.round(recStartRef.current - anchorRef.current)) : null,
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
    const rec = await recorder.stop();
    if (!rec) return;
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
  }, [recorder, submitAttempt]);

  // A forgotten recording stops on its own.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const t = setTimeout(() => finishRecording({ auto: true }), MAX_RECORDING_MS);
    return () => clearTimeout(t);
  }, [phase.name, finishRecording]);

  // Space finishes the recording on a keyboard.
  useEffect(() => {
    if (phase.name !== "recording") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        finishRecording();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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

  const skip = useCallback(() => {
    stopSpeaking();
    recorder.cancel();
    props.onNext();
  }, [props, recorder]);

  return (
    <div className="flex min-h-dvh flex-col">
      <DrillHeader {...props} onEnd={() => { stopSpeaking(); recorder.cancel(); props.onEnd(); }} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-7 pb-8 sm:px-14">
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

function DrillHeader(props: { index: number; total: number; timeLeft: string; onEnd: () => void }) {
  return (
    <header className="pt-safe mx-auto w-full max-w-6xl px-7 sm:px-14 sm:pt-5">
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
          <div className="mt-6">
            <p className="cap mb-1">Jak by to řekl kolega · příklad</p>
            <p className="font-serif text-lg italic sm:text-xl">{item.reference_answers[0]}</p>
          </div>
        </div>
      )}

      {phase.name === "error" && (
        <div className="mt-10 border-t border-line pt-5">
          <p className="text-sm text-bad">{phase.message}</p>
          <div className="mt-4 flex flex-wrap gap-6">
            <button type="button" onClick={props.onRetry} className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4">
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
            <button type="button" onClick={props.onRetry} className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4">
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
        <p className="mt-1 hidden text-[13px] text-muted sm:block">Mezerník ukončí nahrávání</p>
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
  const [repeat, setRepeat] = useState<RepeatState>({ name: "idle" });
  const [excluded, setExcluded] = useState(false);
  const [dispute, setDispute] = useState<{ state: "idle" | "loading" | "done" | "error"; message?: string }>({ state: "idle" });
  const [excludeError, setExcludeError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [typed, setTyped] = useState("");

  // After "Nesouhlasím" the parent swaps in the second opinion, so `result` is always current.
  const grade = result.grade;
  const target = grade ? repeatTarget(grade) : "";
  const hadErrors = !!grade && (!result.passed || grade.errors.some((e) => e.severity !== "cosmetic"));
  const tries = repeat.name === "result" ? repeat.tries : 0;
  const canContinue =
    excluded ||
    !grade ||
    !hadErrors ||
    repeat.name === "micError" ||
    (repeat.name === "result" && (repeat.passed || repeat.tries >= 2));

  async function checkRepeat(said: string) {
    setRepeat({ name: "checking" });
    try {
      const r = await postJson<{ passed: boolean }>(`/api/attempts/${result.attemptId}/repeat`, { text: said, target });
      setRepeat({ name: "result", passed: r.passed, said, tries: tries + 1 });
    } catch {
      setRepeat({ name: "result", passed: false, said, tries: tries + 1 });
    }
  }

  async function toggleRepeatRecording() {
    if (repeat.name === "recording") {
      const rec = await recorder.stop();
      if (!rec) return;
      setRepeat({ name: "checking" });
      try {
        const t = await transcribe(rec.blob, rec.mimeType);
        await checkRepeat(t.text);
      } catch {
        setRepeat({ name: "result", passed: false, said: "", tries: tries + 1 });
      }
      return;
    }
    try {
      await recorder.start();
      setRepeat({ name: "recording" });
    } catch {
      // Without a microphone the mandatory repeat cannot happen: say so and let the user go on.
      setRepeat({ name: "micError" });
    }
  }

  // The repeat recording also stops on its own.
  const toggleRef = useRef(toggleRepeatRecording);
  useEffect(() => {
    toggleRef.current = toggleRepeatRecording;
  });
  useEffect(() => {
    if (repeat.name !== "recording") return;
    const t = setTimeout(() => toggleRef.current(), MAX_REPEAT_RECORDING_MS);
    return () => clearTimeout(t);
  }, [repeat.name]);

  async function exclude() {
    setExcludeError(null);
    try {
      await postJson(`/api/attempts/${result.attemptId}/exclude`);
      setExcluded(true);
    } catch (e) {
      setExcludeError(`Vyřazení se nepovedlo: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function disagree() {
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

  const passed = result.passed;

  return (
    <div className="flex flex-1 flex-col pt-8 sm:pt-10">
      {grade ? (
        <div className="border-b border-line pb-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Verdict passed={passed} onTime={result.onTime} grade={grade} />
            <SpeedLine metrics={result.metrics} item={item} inputMode={inputMode} />
          </div>
          {dispute.state === "done" && (
            <p className="mt-2 text-[13px] text-muted">Druhý názor (silnější model). Původní hodnocení je uložené ve sporech.</p>
          )}
        </div>
      ) : (
        <div className="border-b border-line pb-5">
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
        </div>
      )}

      {props.autoStopped && (
        <div className="mt-4">
          <AutoStopNote />
        </div>
      )}
      {result.metrics.retried && (
        <p className="mt-3 text-[13px] text-muted">Opakovaný pokus: rychlost se do statistik nepočítá.</p>
      )}

      {excluded && (
        <div className="mt-5 rounded-lg bg-wash p-4 text-sm">
          Pokus je vyřazený ze statistik.{" "}
          <button type="button" onClick={props.onRetryItem} className="font-semibold text-accent underline underline-offset-4">
            Nahrát znovu
          </button>
        </div>
      )}

      <div className="mt-6 flex flex-1 flex-col gap-8 sm:flex-row sm:gap-14">
        <div className="flex flex-col gap-6 sm:flex-[1.4]">
          {grade ? (
            <GradeBody grade={grade} responseText={text} />
          ) : (
            <div>
              <p className="cap mb-1">Co jsi řekl</p>
              <p className="font-serif text-2xl leading-relaxed">{text}</p>
            </div>
          )}
        </div>
        <aside className="sm:flex-1 sm:border-l sm:border-line sm:pl-10">
          <GradeAside grade={grade} item={item} />
        </aside>
      </div>

      {/* Repeat step */}
      {grade && !excluded && (
        <div className="mt-8 border-t border-line pt-5">
          <p className="cap mb-1">{hadErrors ? "Teď to řekni správně" : "Zopakuj si to nahlas (nepovinné)"}</p>
          <p className="font-serif text-lg leading-snug sm:text-xl">{target}</p>
          {repeat.name === "micError" && (
            <p className="mt-2 text-sm text-err">Mikrofon se nepodařilo spustit. Zkus to znovu, nebo pokračuj dál.</p>
          )}
          {repeat.name === "result" && (
            <p className={`mt-2 text-sm ${repeat.passed ? "text-ok" : "text-err"}`}>
              {repeat.passed ? "✓ Sedí." : repeat.tries >= 2 ? "Pořád to nesedí – můžeš pokračovat." : "Ještě to nesedí, zkus to znovu."}
              {repeat.said && (
                <span className="text-muted">
                  {" "}
                  {inputMode === "voice" ? "Slyšel jsem" : "Napsal jsi"}: „{repeat.said}“
                </span>
              )}
            </p>
          )}
          {inputMode === "voice" ? (
            !(repeat.name === "result" && repeat.passed) && (
              <button
                type="button"
                onClick={toggleRepeatRecording}
                disabled={repeat.name === "checking"}
                className={`mt-4 h-14 w-full rounded-full px-8 text-base font-semibold sm:w-auto ${
                  repeat.name === "recording" ? "bg-ink text-white" : "bg-accent text-white"
                } disabled:opacity-60`}
              >
                {repeat.name === "recording"
                  ? "Hotovo ■"
                  : repeat.name === "checking"
                    ? "Kontroluji…"
                    : repeat.name === "result" || repeat.name === "micError"
                      ? "Zkusit znovu"
                      : "Řekni to znovu, správně"}
              </button>
            )
          ) : (
            !(repeat.name === "result" && repeat.passed) && (
              <form
                className="mt-3 flex flex-col gap-3 sm:flex-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (typed.trim()) checkRepeat(typed.trim());
                }}
              >
                <label htmlFor="repeat" className="sr-only">
                  Napiš opravenou větu
                </label>
                <input
                  id="repeat"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onPaste={(e) => e.preventDefault()}
                  autoComplete="off"
                  className="h-12 flex-1 border-b border-line-strong bg-transparent font-serif text-lg outline-none focus:border-accent"
                  placeholder="Napiš opravenou větu"
                />
                <button type="submit" className="h-12 rounded-full bg-accent px-6 font-semibold text-white">
                  Zkontrolovat
                </button>
              </form>
            )
          )}
        </div>
      )}

      <div className="pb-safe mt-8 flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:gap-6">
        {grade && !excluded && (
          <div className="flex justify-center gap-6 sm:justify-start">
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
          </div>
        )}
        {dispute.state === "error" && <p className="text-xs text-bad">{dispute.message}</p>}
        {excludeError && <p className="text-xs text-bad">{excludeError}</p>}
        <span className="hidden flex-1 sm:block" />
        <button
          type="button"
          onClick={props.onNext}
          disabled={!canContinue}
          className="h-14 rounded-full border border-ink px-8 text-base font-semibold text-ink disabled:border-line-strong disabled:text-faint"
        >
          {props.timeUp ? "Dokončit session" : "Další věta →"}
        </button>
      </div>
    </div>
  );
}
