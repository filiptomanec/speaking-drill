"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, Suspense, use, useCallback, useEffect, useState } from "react";
import { type InputMode, type Mode, SESSION_MINUTES } from "@/lib/config";
import type { Item } from "@/lib/types";
import { Drill } from "./drill";
import { Summary, type SessionSummary } from "./summary";
import { updateSettings, useSettings } from "./settings";
import { unlockAudio } from "./sounds";
import { unlockTts } from "./tts";
import { useRecorder } from "./use-recorder";

type Minutes = (typeof SESSION_MINUTES)[number];

const MINUTE_WORD: Record<Minutes, string> = {
  5: "pětiminutovku",
  10: "desetiminutovku",
  20: "dvacetiminutovku",
  30: "třicetiminutovku",
};

const MODES: { id: Mode; title: string; desc: string }[] = [
  { id: "quick_answer", title: "Rychlá odpověď", desc: "Uslyšíš otázku, odpovídáš 20–40 vteřin." },
  { id: "translation", title: "Bleskový překlad", desc: "Česká pracovní věta, řekneš ji anglicky." },
];

type Running = {
  sessionId: string;
  items: Item[];
  index: number;
  endsAt: number;
  mode: Mode;
  inputMode: InputMode;
};

type Prefs = { minutes: Minutes; mode: Mode; inputMode: InputMode };
const PREFS_KEY = "drill-prefs-v1";

function loadPrefs(): Prefs {
  const fallback: Prefs = { minutes: 10, mode: "translation", inputMode: "voice" };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<Prefs>) } : fallback;
  } catch {
    return fallback;
  }
}

function formatLeft(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type DueByMode = Partial<Record<Mode, number>>;

export function Trainer({
  aside,
  dueByMode,
  duePromise,
}: {
  aside?: ReactNode;
  dueByMode?: DueByMode;
  /** Streams in from the server; the trainer renders (and works) before it resolves. */
  duePromise?: Promise<DueByMode>;
}) {
  const router = useRouter();
  const recorder = useRecorder();
  const [prefs, setPrefs] = useState<Prefs>({ minutes: 10, mode: "translation", inputMode: "voice" });
  const [running, setRunning] = useState<Running | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0); // set when a session starts

  // localStorage is only available after hydration.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setPrefs(loadPrefs()), []);
  const update = (p: Partial<Prefs>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  // Lock page scroll behind the full-screen drill.
  useEffect(() => {
    if (!running && !summary) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [running, summary]);

  async function start(inputMode: InputMode = prefs.inputMode) {
    setError(null);
    setStarting(true);
    // iOS only plays sound started by a tap: unlock speech and Web Audio now.
    unlockTts();
    unlockAudio();
    try {
      if (inputMode === "voice") {
        try {
          await recorder.ensureStream();
        } catch {
          throw new Error("Nemám přístup k mikrofonu. Povol ho v prohlížeči, nebo přepni na Text.");
        }
      }
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: prefs.mode, inputMode, minutes: prefs.minutes }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setNow(Date.now());
      setRunning({
        sessionId: json.sessionId,
        items: json.items,
        index: 0,
        endsAt: Date.now() + prefs.minutes * 60_000,
        mode: prefs.mode,
        inputMode,
      });
    } catch (e) {
      recorder.release();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  const finish = useCallback(async () => {
    if (!running) return;
    setFinishing(true);
    recorder.release();
    try {
      const res = await fetch(`/api/sessions/${running.sessionId}/finish`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setSummary({ ...(json as SessionSummary), mode: running.mode, inputMode: running.inputMode });
    } catch (e) {
      // Back to the start screen with the reason; the answers themselves are already saved.
      setSummary(null);
      setError(`Shrnutí se nepovedlo načíst (${e instanceof Error ? e.message : String(e)}). Odpovědi jsou uložené.`);
    } finally {
      setRunning(null);
      setFinishing(false);
    }
  }, [recorder, running]);

  const next = useCallback(() => {
    if (!running) return;
    const timeUp = Date.now() >= running.endsAt;
    if (timeUp || running.index + 1 >= running.items.length) {
      finish();
      return;
    }
    setRunning({ ...running, index: running.index + 1 });
  }, [finish, running]);

  if (summary) {
    return (
      <Overlay>
        <Summary
          summary={summary}
          onClose={() => {
            setSummary(null);
            router.refresh();
          }}
          onAgain={() => {
            setSummary(null);
            router.refresh();
            start();
          }}
        />
      </Overlay>
    );
  }

  if (running) {
    const item = running.items[running.index];
    const left = running.endsAt - now;
    return (
      <Overlay>
        {finishing ? (
          <div className="flex min-h-dvh items-center justify-center font-serif text-xl text-muted">Počítám shrnutí…</div>
        ) : (
          <Drill
            key={`${item.id}-${running.index}`}
            item={item}
            index={running.index}
            total={Math.max(running.index + 1, estimateTotal(running))}
            sessionId={running.sessionId}
            inputMode={running.inputMode}
            recorder={recorder}
            timeLeft={formatLeft(left)}
            timeUp={left <= 0 || running.index + 1 >= running.items.length}
            onNext={next}
            onEnd={finish}
          />
        )}
      </Overlay>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-10 pt-10 sm:flex-row sm:gap-20 sm:pt-16">
      <section className="flex flex-1 flex-col sm:max-w-xl">
        <h1 className="font-serif text-[40px] leading-[1.05] sm:text-[56px]">Kolik času dnes máš?</h1>

        <div className="mt-7 flex gap-2.5" role="radiogroup" aria-label="Délka">
          {SESSION_MINUTES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={prefs.minutes === m}
              onClick={() => update({ minutes: m })}
              className={`h-12 min-w-[64px] flex-1 rounded-full border text-base font-medium sm:h-14 sm:flex-none sm:px-7 ${
                prefs.minutes === m ? "border-ink bg-ink text-white" : "border-line-strong text-ink"
              }`}
            >
              {m} min
            </button>
          ))}
        </div>

        <div className="mt-10" role="radiogroup" aria-label="Režim">
          <p className="cap mb-1">Režim</p>
          {MODES.map((m) => {
            const selected = prefs.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => update({ mode: m.id })}
                className="flex w-full items-start gap-4 border-b border-line py-4 text-left"
              >
                <span
                  className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    selected ? "border-accent" : "border-line-strong"
                  }`}
                >
                  {selected && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
                </span>
                <span>
                  <span className={`block font-serif text-xl ${selected ? "text-ink" : "text-muted"}`}>{m.title}</span>
                  <span className="block text-sm text-muted">{m.desc}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex items-center gap-3 text-sm">
          <span className="text-muted">Odpovídám</span>
          {(["voice", "text"] as const).map((im, i) => (
            <span key={im} className="flex items-center gap-3">
              {i > 0 && <span className="text-faint">/</span>}
              <button
                type="button"
                onClick={() => update({ inputMode: im })}
                aria-pressed={prefs.inputMode === im}
                className={`min-h-11 ${
                  prefs.inputMode === im ? "font-semibold text-ink underline decoration-2 underline-offset-4" : "text-muted"
                }`}
              >
                {im === "voice" ? "Hlas" : "Text"}
              </button>
            </span>
          ))}
        </div>

        <SoundSettings />

        {error && <p className="mt-4 text-sm text-bad">{error}</p>}

        <div className="mt-auto pt-10 sm:mt-10">
          <button
            type="button"
            onClick={() => start()}
            disabled={starting}
            className="h-14 w-full rounded-full bg-accent text-base font-semibold text-white disabled:opacity-60 sm:w-auto sm:px-10"
          >
            {starting ? "Připravuji…" : `Začít ${MINUTE_WORD[prefs.minutes]}`}
          </button>
          <p className="mt-3 text-center text-[13px] text-muted sm:text-left">
            {duePromise ? (
              <Suspense fallback={null}>
                <DueFromPromise promise={duePromise} mode={prefs.mode} />
              </Suspense>
            ) : (
              <DueNote due={dueByMode?.[prefs.mode] ?? 0} />
            )}
            {prefs.inputMode === "voice" ? (
              <button type="button" onClick={() => update({ inputMode: "text" })} className="underline underline-offset-4">
                Raději napíšu
              </button>
            ) : (
              <button type="button" onClick={() => update({ inputMode: "voice" })} className="underline underline-offset-4">
                Raději řeknu nahlas
              </button>
            )}
          </p>
        </div>
      </section>
      {aside && <aside className="hidden sm:block sm:w-80 sm:border-l sm:border-line sm:pl-10">{aside}</aside>}
    </div>
  );
}

function SoundSettings() {
  const settings = useSettings();
  const [open, setOpen] = useState(false);
  const rows: { key: keyof typeof settings; label: string }[] = [
    { key: "sounds", label: "Zvuky (signál k mluvení, tóny verdiktu)" },
    { key: "autoPlayTarget", label: "Přečíst „Řekni to takhle“ nahlas" },
    { key: "autoRecordRepeat", label: "Nahrávat zopakování samo" },
  ];
  return (
    <div className="mt-1 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center gap-2 text-muted"
      >
        <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>
          ›
        </span>
        Zvuk a automatika
      </button>
      {open && (
        <div className="flex flex-col pb-2 pl-5">
          {rows.map((r) => (
            <label key={r.key} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={settings[r.key]}
                onChange={(e) => updateSettings({ [r.key]: e.target.checked })}
                className="h-5 w-5 accent-accent"
              />
              <span>{r.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function DueFromPromise({ promise, mode }: { promise: Promise<DueByMode>; mode: Mode }) {
  return <DueNote due={use(promise)[mode] ?? 0} />;
}

function DueNote({ due }: { due: number }) {
  if (due <= 0) return null;
  return <>{`Vrátí se ${due} ${due === 1 ? "věta" : due < 5 ? "věty" : "vět"} z minula · `}</>;
}

/** The server sends a few spare items beyond what fits in the time; the bar shows the planned count. */
function estimateTotal(r: Running) {
  return r.items.length > 3 ? r.items.length - 3 : r.items.length;
}

function Overlay({ children }: { children: ReactNode }) {
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-paper">{children}</div>;
}
