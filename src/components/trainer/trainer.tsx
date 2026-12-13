"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, Suspense, use, useCallback, useEffect, useRef, useState } from "react";
import { Icon, type Outcome } from "@/components/ink";
import { Segmented } from "@/components/segmented";
import { type InputMode, type Mode, SECONDS_PER_ITEM, SESSION_MINUTES } from "@/lib/config";
import type { StartConversationResponse } from "@/lib/conversation";
import { MONOLOGUE_TOPICS, type MonologueTopic, topicName } from "@/lib/monologue";
import type { Item } from "@/lib/types";
import { Drill, PracticeChip, type ReviewRecord, ReviewView } from "./drill";
import { TRAINER_HOME_EVENT } from "@/components/nav";
import { ConversationDrill } from "./conversation";
import { MonologueDrill, type RoundStart } from "./monologue";
import { Summary, type SessionSummary } from "./summary";
import { updateSettings, useSettings } from "./settings";
import { unlockAudio } from "./sounds";
import { stopSpeaking, unlockTts } from "./tts";
import { useRecorder } from "./use-recorder";

type Minutes = (typeof SESSION_MINUTES)[number];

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
  minutes: number;
  /** Result of each sentence so far, for the progress segments. */
  results: (Outcome | null)[];
  /** What each answered sentence showed, for looking back at it (index → record). */
  records: Record<number, ReviewRecord>;
  /** Set while he looks back: the session clock stands still. */
  pausedAt: number | null;
  /** "Procvičit" from the stats page: the topic; the set has no time limit. */
  practice?: string;
};

/** A "Procvičit" set from the stats page: /?practice=<topic>&items=<ids>&input=voice|text. */
export type Practice = { label: string; itemIds: string[]; inputMode: InputMode };

export function readPractice(search: string): Practice | null {
  const q = new URLSearchParams(search);
  const label = q.get("practice")?.trim();
  const itemIds = (q.get("items") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!label || itemIds.length === 0) return null;
  return { label: label.slice(0, 60), itemIds: itemIds.slice(0, 16), inputMode: q.get("input") === "text" ? "text" : "voice" };
}

/** "1 věta", "3 věty", "8 vět". */
export function sentencesLabel(n: number) {
  return `${n} ${n === 1 ? "věta" : n >= 2 && n <= 4 ? "věty" : "vět"}`;
}

type Screen = "monologue" | "conversation" | "settings";

function readScreen(search: string): Screen | null {
  const s = new URLSearchParams(search).get("screen");
  return s === "monologue" || s === "conversation" || s === "settings" ? s : null;
}

/** Back to the training start screen from a mode's start screen. */
function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="anim-up -ml-1.5 mb-2 flex min-h-11 items-center gap-1 self-start pr-3 text-[14px] text-muted">
      <Icon name="back" className="h-5 w-5" />
      Trénink
    </button>
  );
}

type Prefs = { minutes: Minutes; mode: Mode; inputMode: InputMode; topic: MonologueTopic };
const PREFS_KEY = "drill-prefs-v1";

function loadPrefs(): Prefs {
  const fallback: Prefs = { minutes: 10, mode: "translation", inputMode: "voice", topic: "interview" };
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
  weekStrip,
  dueByMode,
  duePromise,
}: {
  aside?: ReactNode;
  /** This week on a phone: one line between two rules (the computer has the side panel). */
  weekStrip?: ReactNode;
  dueByMode?: DueByMode;
  /** Streams in from the server; the trainer renders (and works) before it resolves. */
  duePromise?: Promise<DueByMode>;
}) {
  const router = useRouter();
  const recorder = useRecorder();
  const [prefs, setPrefs] = useState<Prefs>({ minutes: 10, mode: "translation", inputMode: "voice", topic: "interview" });
  const [running, setRunning] = useState<Running | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0); // set when a session starts
  /** The earlier sentence being looked at (null: the current one is on screen). */
  const [review, setReview] = useState<number | null>(null);
  const [practice, setPractice] = useState<Practice | null>(null);
  /** The "Třikrát rychleji" start screen is open. */
  const [monologue, setMonologue] = useState(false);
  /** A "Třikrát rychleji" round is running. */
  const [round, setRound] = useState<RoundStart | null>(null);
  /** The "Rozhovor" start screen is open. */
  const [conversation, setConversation] = useState(false);
  /** A "Rozhovor" is running. */
  const [talk, setTalk] = useState<StartConversationResponse | null>(null);
  /** The panel with length, mode, input and sound is open. */
  const [settingsOpen, setSettingsOpen] = useState(false);

  // localStorage and the address are only available after hydration.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefs(loadPrefs());
    setPractice(readPractice(window.location.search));
    applyScreen(readScreen(window.location.search));
    // The back gesture closes a start screen; "Trénink" in the menu does too.
    const onPop = () => applyScreen(readScreen(window.location.search));
    const onHome = () => applyScreen(null);
    window.addEventListener("popstate", onPop);
    window.addEventListener(TRAINER_HOME_EVENT, onHome);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener(TRAINER_HOME_EVENT, onHome);
    };
  }, []);
  function applyScreen(s: Screen | null) {
    setMonologue(s === "monologue");
    setConversation(s === "conversation");
    setSettingsOpen(s === "settings");
  }
  /** Opens the settings panel or the start screen of a mode as its own history entry (back closes it). */
  function openScreen(s: Screen) {
    setError(null);
    applyScreen(s);
    window.history.pushState({ trainerScreen: s }, "", `?screen=${s}`);
  }
  function closeScreen() {
    setError(null);
    applyScreen(null);
    if (!readScreen(window.location.search)) return;
    // Opened from here: step back, so the back gesture does not reopen it. Opened from a link: drop it.
    if ((window.history.state as { trainerScreen?: string } | null)?.trainerScreen) window.history.back();
    else window.history.replaceState(null, "", window.location.pathname);
  }
  function leavePractice() {
    setPractice(null);
    window.history.replaceState(null, "", window.location.pathname);
  }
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
    if (!running && !summary && !round && !talk) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [running, summary, round, talk]);

  async function start(inputMode: InputMode = practice?.inputMode ?? prefs.inputMode) {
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
        body: JSON.stringify(practice ? { itemIds: practice.itemIds, inputMode } : { mode: prefs.mode, inputMode, minutes: prefs.minutes }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setNow(Date.now());
      const items = json.items as Item[];
      const practiceMinutes = Math.max(1, Math.ceil(items.reduce((s, i) => s + SECONDS_PER_ITEM[i.mode], 0) / 60));
      setRunning({
        sessionId: json.sessionId,
        items,
        index: 0,
        // A practice set ends with its last sentence, not on time.
        endsAt: practice ? Date.now() + 7 * 86400000 : Date.now() + prefs.minutes * 60_000,
        mode: practice ? (json.mode as Mode) : prefs.mode,
        inputMode,
        minutes: practice ? practiceMinutes : prefs.minutes,
        results: [],
        records: {},
        pausedAt: null,
        practice: practice?.label,
      });
      if (practice) leavePractice();
    } catch (e) {
      recorder.release();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  async function startMonologue() {
    setError(null);
    setStarting(true);
    unlockTts();
    unlockAudio();
    try {
      try {
        await recorder.ensureStream();
      } catch {
        throw new Error("Nemám přístup k mikrofonu. Povol ho v prohlížeči.");
      }
      const res = await fetch("/api/monologue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: prefs.topic }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setRound(json as RoundStart);
    } catch (e) {
      recorder.release();
      setRound(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  async function startConversation() {
    setError(null);
    setStarting(true);
    unlockTts();
    unlockAudio();
    try {
      try {
        await recorder.ensureStream();
      } catch {
        throw new Error("Nemám přístup k mikrofonu. Povol ho v prohlížeči.");
      }
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: prefs.topic }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setTalk(json as StartConversationResponse);
    } catch (e) {
      recorder.release();
      setTalk(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  function endConversation() {
    recorder.release();
    setTalk(null);
    router.refresh();
  }

  function endMonologue() {
    recorder.release();
    setRound(null);
    router.refresh();
  }

  const finish = useCallback(async () => {
    if (!running) return;
    setFinishing(true);
    recorder.release();
    try {
      const res = await fetch(`/api/sessions/${running.sessionId}/finish`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Chyba ${res.status}`);
      setSummary({ ...(json as SessionSummary), mode: running.mode, inputMode: running.inputMode, minutes: running.minutes });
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

  const onRecord = useCallback((rec: ReviewRecord) => {
    setRunning((r) => (r ? { ...r, records: { ...r.records, [r.index]: rec } } : r));
  }, []);

  const openReview = useCallback((i: number) => {
    setRunning((r) => (r && r.pausedAt === null ? { ...r, pausedAt: Date.now() } : r));
    setReview(i);
  }, []);

  const closeReview = useCallback(() => {
    stopSpeaking();
    // The clock goes on from where it stood.
    setRunning((r) => (r && r.pausedAt !== null ? { ...r, endsAt: r.endsAt + (Date.now() - r.pausedAt), pausedAt: null } : r));
    setNow(Date.now());
    setReview(null);
  }, []);

  const onOutcome = useCallback((o: Outcome | null) => {
    setRunning((r) => {
      if (!r || r.results[r.index] === o) return r;
      const results = [...r.results];
      results[r.index] = o;
      return { ...r, results };
    });
  }, []);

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

  if (round) {
    return (
      <Overlay>
        {starting ? (
          <div className="flex min-h-dvh items-center justify-center font-serif text-xl text-muted">Vybírám další téma…</div>
        ) : (
          <MonologueDrill key={round.roundId} round={round} recorder={recorder} onEnd={endMonologue} onAgain={() => void startMonologue()} />
        )}
      </Overlay>
    );
  }

  if (talk) {
    return (
      <Overlay>
        {starting ? (
          <div className="flex min-h-dvh items-center justify-center font-serif text-xl text-muted">Připravuji další rozhovor…</div>
        ) : (
          <ConversationDrill key={talk.conversationId} start={talk} recorder={recorder} onEnd={endConversation} onAgain={() => void startConversation()} />
        )}
      </Overlay>
    );
  }

  if (running) {
    const item = running.items[running.index];
    const left = running.endsAt - (running.pausedAt ?? now);
    const total = Math.max(running.index + 1, estimateTotal(running));
    const reviewable = Object.keys(running.records)
      .map(Number)
      .filter((i) => i < running.index)
      .sort((a, b) => a - b);
    const viewing = review !== null && running.records[review] ? review : null;
    const clock = running.practice ? sentencesLabel(running.items.length - running.index) : formatLeft(left);
    return (
      <Overlay>
        {finishing ? (
          <div className="flex min-h-dvh items-center justify-center font-serif text-xl text-muted">Počítám shrnutí…</div>
        ) : (
          <>
            <Drill
              key={`${item.id}-${running.index}`}
              item={item}
              index={running.index}
              total={total}
              sessionId={running.sessionId}
              inputMode={running.inputMode}
              recorder={recorder}
              timeLeft={clock}
              timeUp={left <= 0 || running.index + 1 >= running.items.length}
              results={running.results}
              nextItem={running.items[running.index + 1]}
              onOutcome={onOutcome}
              onNext={next}
              onEnd={finish}
              practiceLabel={running.practice}
              reviewing={viewing !== null}
              reviewable={reviewable}
              onReview={openReview}
              onRecord={onRecord}
            />
            {viewing !== null && (
              <ReviewView
                key={viewing}
                item={running.items[viewing]}
                record={running.records[viewing]}
                viewing={viewing}
                index={running.index}
                total={total}
                results={running.results}
                inputMode={running.inputMode}
                timeLeft={clock}
                reviewable={reviewable}
                onPick={openReview}
                onReturn={closeReview}
                onEnd={() => {
                  stopSpeaking();
                  setReview(null);
                  finish();
                }}
              />
            )}
          </>
        )}
      </Overlay>
    );
  }

  const dueNote = duePromise ? (
    <Suspense fallback={null}>
      <DueFromPromise promise={duePromise} mode={prefs.mode} />
    </Suspense>
  ) : (
    <DueNote due={dueByMode?.[prefs.mode] ?? 0} />
  );
  const mode = MODES.find((m) => m.id === prefs.mode) ?? MODES[0];

  if (monologue && !practice) {
    return (
      <div className="flex flex-1 flex-col pt-6 sm:pt-12">
        <section className="flex flex-1 flex-col sm:max-w-[560px]">
          <BackLink onClick={closeScreen} />
          <h1 className="anim-up font-serif text-[38px] leading-[1.08] sm:text-[54px]">Třikrát rychleji</h1>
          <p className="anim-up mt-2 text-[15px] text-muted">
            Jedna otázka, delší odpověď. Řekneš ji třikrát za sebou: za 90, 60 a 45 vteřin. Obsah už máš vymyšlený, takže trénuješ jen to, jak ho rychle říct.
            Po prvním pokusu dostaneš dvě opravy a fráze, které můžeš použít.
          </p>
          <div className="anim-up mt-5 flex flex-col gap-2">
            <p id="seg-topic" className="cap">
              Téma
            </p>
            <Segmented
              label="Téma"
              labelledBy="seg-topic"
              options={MONOLOGUE_TOPICS.map((t) => ({ value: t, label: topicName(t) }))}
              value={prefs.topic}
              onChange={(t) => update({ topic: t })}
            />
            <p className="text-[13px] text-muted">Každé kolo je nová otázka. Hlasem, asi 5 minut.</p>
          </div>
          {error && <p className="mt-4 text-sm text-bad">{error}</p>}
          <div className="mt-auto flex flex-col gap-2 pt-6 sm:mt-6 sm:pt-0">
            <button
              type="button"
              onClick={() => void startMonologue()}
              disabled={starting}
              className="h-14 w-full rounded-full bg-accent text-[17px] font-semibold text-white transition-transform active:scale-[.97] disabled:opacity-60 sm:w-[280px]"
            >
              {starting ? "Připravuji…" : "Začít · 3 pokusy"}
            </button>
            <button
              type="button"
              onClick={closeScreen}
              className="min-h-11 text-[14px] text-muted underline underline-offset-4 sm:w-[280px]"
            >
              Běžný trénink
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (conversation && !practice) {
    return (
      <div className="flex flex-1 flex-col pt-6 sm:pt-12">
        <section className="flex flex-1 flex-col sm:max-w-[560px]">
          <BackLink onClick={closeScreen} />
          <h1 className="anim-up font-serif text-[38px] leading-[1.08] sm:text-[54px]">Rozhovor</h1>
          <p className="anim-up mt-2 text-[15px] text-muted">
            Pohovor nebo pracovní hovor s AI. Uslyšíš otázku a hned odpovídáš, AI se doptává na to, co řekneš. Během hovoru tě nikdo neopravuje, hodnocení
            dostaneš až na konci: jestli jsi odpovídal k věci, věty k opravě, fráze na příště a jak rychle reaguješ.
          </p>
          <div className="anim-up mt-5 flex flex-col gap-2">
            <p id="seg-talk-topic" className="cap">
              Téma
            </p>
            <Segmented
              label="Téma"
              labelledBy="seg-talk-topic"
              options={MONOLOGUE_TOPICS.map((t) => ({ value: t, label: topicName(t) }))}
              value={prefs.topic}
              onChange={(t) => update({ topic: t })}
            />
            <p className="text-[13px] text-muted">4–6 otázek, asi 5 minut. Hlasem, se sluchátky je to nejpřirozenější.</p>
          </div>
          {error && <p className="mt-4 text-sm text-bad">{error}</p>}
          <div className="mt-auto flex flex-col gap-2 pt-6 sm:mt-6 sm:pt-0">
            <button
              type="button"
              onClick={() => void startConversation()}
              disabled={starting}
              className="h-14 w-full rounded-full bg-accent text-[17px] font-semibold text-white transition-transform active:scale-[.97] disabled:opacity-60 sm:w-[280px]"
            >
              {starting ? "Připravuji…" : "Začít rozhovor"}
            </button>
            <button
              type="button"
              onClick={closeScreen}
              className="min-h-11 text-[14px] text-muted underline underline-offset-4 sm:w-[280px]"
            >
              Běžný trénink
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (practice) {
    return (
      <div className="flex flex-1 flex-col pt-6 sm:pt-12">
        <section className="flex flex-1 flex-col sm:max-w-[560px]">
          <PracticeChip label={practice.label} />
          <h1 className="anim-up mt-3 font-serif text-[38px] leading-[1.08] sm:text-[54px]">Procvičit · {sentencesLabel(practice.itemIds.length)}</h1>
          <p className="anim-up mt-2 text-[15px] text-muted">Nejdřív věty, kde se ti to stalo, pak další na stejné téma. Bez časového limitu.</p>
          <div className="anim-up mt-5 flex flex-col gap-2">
            <p id="seg-input-practice" className="cap">
              Odpovídám
            </p>
            <Segmented
              label="Odpovídám"
              labelledBy="seg-input-practice"
              options={[
                { value: "voice" as const, label: "Hlasem" },
                { value: "text" as const, label: "Textem" },
              ]}
              value={practice.inputMode}
              onChange={(im) => setPractice({ ...practice, inputMode: im })}
            />
          </div>
          {error && <p className="mt-4 text-sm text-bad">{error}</p>}
          <div className="mt-auto flex flex-col gap-2 pt-6 sm:mt-6 sm:pt-0">
            <button
              type="button"
              onClick={() => start()}
              disabled={starting}
              className="h-14 w-full rounded-full bg-accent text-[17px] font-semibold text-white transition-transform active:scale-[.97] disabled:opacity-60 sm:w-[280px]"
            >
              {starting ? "Připravuji…" : `Začít · ${sentencesLabel(practice.itemIds.length)}`}
            </button>
            <button type="button" onClick={leavePractice} className="min-h-11 text-[14px] text-muted underline underline-offset-4 sm:w-[280px]">
              Běžný trénink
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col pt-6 sm:flex-row sm:gap-20 sm:pt-12">
      <section className="flex flex-1 flex-col sm:max-w-[560px]">
        <h1 className="anim-up font-serif text-[38px] leading-[1.08] sm:text-[54px]">Co dnes potrénuješ?</h1>

        <div className="anim-up mt-5 flex flex-col gap-3 rounded-2xl border border-line-strong p-[18px]">
          <p className="cap">Denní trénink</p>
          <p className="font-serif text-[23px] leading-[1.2] text-pretty">
            {mode.title} · {prefs.inputMode === "voice" ? "hlasem" : "textem"} · {prefs.minutes} min
          </p>
          <div className="-mt-1">
            <p key={mode.id} className="text-[13px] text-muted">
              {mode.desc}
            </p>
            {dueNote}
          </div>
          {error && <p className="text-sm text-bad">{error}</p>}
          <button
            type="button"
            onClick={() => start()}
            disabled={starting}
            className="h-14 w-full rounded-full bg-accent text-[17px] font-semibold text-white transition-transform active:scale-[.97] disabled:opacity-60"
          >
            {starting ? "Připravuji…" : `Začít · ${prefs.minutes} min`}
          </button>
          <button
            type="button"
            onClick={() => openScreen("settings")}
            className="min-h-11 self-center px-2 text-[14px] text-muted underline underline-offset-4"
          >
            Změnit délku, režim a zvuk
          </button>
        </div>

        <div className="anim-up mt-6">
          <p className="cap mb-1">Delší mluvení</p>
          <ModeRow icon="repeat" title="Třikrát rychleji" line="Jedna odpověď za 90, 60 a 45 s" minutes={5} onClick={() => openScreen("monologue")} />
          <ModeRow icon="chat" title="Rozhovor" line="Pohovor nebo meeting, AI se doptává" minutes={5} onClick={() => openScreen("conversation")} />
        </div>

        {weekStrip && <div className="sm:hidden">{weekStrip}</div>}
      </section>
      {aside && <aside className="mt-14 hidden sm:block sm:w-80 sm:border-l sm:border-line sm:pl-10">{aside}</aside>}

      {settingsOpen && (
        <SettingsSheet onClose={closeScreen}>
          <div className="flex flex-col gap-2">
            <p id="seg-minutes" className="cap">
              Délka
            </p>
            <Segmented
              label="Délka"
              labelledBy="seg-minutes"
              options={SESSION_MINUTES.map((m) => ({ value: m, label: `${m} min` }))}
              value={prefs.minutes}
              onChange={(m) => update({ minutes: m })}
            />
          </div>
          <div className="flex flex-col gap-2">
            <p id="seg-mode" className="cap">
              Režim
            </p>
            <Segmented
              label="Režim"
              labelledBy="seg-mode"
              options={MODES.map((m) => ({ value: m.id, label: m.title }))}
              value={prefs.mode}
              onChange={(m) => update({ mode: m })}
            />
            <p key={mode.id} className="anim-up min-h-[18px] text-[13px] text-muted">
              {mode.desc}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <p id="seg-input" className="cap">
              Odpovídám
            </p>
            <Segmented
              label="Odpovídám"
              labelledBy="seg-input"
              options={[
                { value: "voice" as const, label: "Hlasem" },
                { value: "text" as const, label: "Textem" },
              ]}
              value={prefs.inputMode}
              onChange={(im) => update({ inputMode: im })}
            />
          </div>
          <SoundSettings />
        </SettingsSheet>
      )}
    </div>
  );
}

const MODE_ICONS = {
  repeat: (
    <>
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 9" />
      <path d="M20 4v5h-5" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15" />
      <path d="M4 20v-5h5" />
    </>
  ),
  chat: (
    <>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
      <path d="M9 11h6" />
      <path d="M9 14h4" />
    </>
  ),
};

/** A longer speaking exercise on the start screen: opens its own start screen. */
function ModeRow(props: { icon: keyof typeof MODE_ICONS; title: string; line: string; minutes: number; onClick: () => void }) {
  return (
    <button type="button" onClick={props.onClick} className="flex min-h-16 w-full items-center gap-3.5 border-b border-line py-3 text-left">
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          {MODE_ICONS[props.icon]}
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{props.title}</span>
        <span className="block text-[13px] text-muted">{props.line}</span>
      </span>
      <span className="flex-none text-[13px] text-muted">{props.minutes} min</span>
    </button>
  );
}

/** The daily training's settings, in a panel from the bottom (centred on a wide screen). */
function SettingsSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    titleRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button type="button" tabIndex={-1} aria-label="Zavřít nastavení" onClick={onClose} className="sheet-scrim absolute inset-0 bg-ink/45" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="sheet-panel pb-safe relative flex max-h-[92dvh] w-full flex-col gap-4 overflow-y-auto rounded-t-[22px] bg-paper px-6 pt-2.5 sm:max-w-[480px] sm:rounded-[22px] sm:pt-6 sm:pb-6"
      >
        <span aria-hidden="true" className="h-1 w-10 flex-none self-center rounded bg-line-strong sm:hidden" />
        <h2 id="settings-title" ref={titleRef} tabIndex={-1} className="font-serif text-[26px] leading-tight outline-none">
          Denní trénink
        </h2>
        {children}
        <button
          type="button"
          onClick={onClose}
          className="mb-4 h-14 w-full flex-none rounded-full bg-accent text-[17px] font-semibold text-white transition-transform active:scale-[.97] sm:mb-0"
        >
          Hotovo
        </button>
      </section>
    </div>
  );
}

function SoundSettings() {
  const settings = useSettings();
  const rows: { key: "sounds" | "autoPlayTarget" | "autoRecordRepeat"; label: string }[] = [
    { key: "sounds", label: "Zvuky (signál k mluvení, tóny verdiktu)" },
    { key: "autoPlayTarget", label: "Přečíst „Řekni to takhle“ nahlas" },
    { key: "autoRecordRepeat", label: "Nahrávat zopakování samo" },
  ];
  return (
    <div className="flex flex-col">
      <p className="cap">Zvuk a automatika</p>
      {rows.map((r) => (
        <label key={r.key} className="flex min-h-12 items-center justify-between gap-4 border-b border-line text-[15px]">
          <span>{r.label}</span>
          <input type="checkbox" checked={settings[r.key]} onChange={(e) => updateSettings({ [r.key]: e.target.checked })} className="peer sr-only" />
          <span
            aria-hidden="true"
            className="flex h-[26px] w-11 flex-none rounded-full bg-line-strong p-[3px] transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent [&>span]:transition-transform peer-checked:[&>span]:translate-x-[18px]"
          >
            <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
          </span>
        </label>
      ))}
    </div>
  );
}

function DueFromPromise({ promise, mode }: { promise: Promise<DueByMode>; mode: Mode }) {
  return <DueNote due={use(promise)[mode] ?? 0} />;
}

function DueNote({ due }: { due: number }) {
  if (due <= 0) return null;
  return <p className="anim-up mt-2 text-sm text-muted">{`Vrátí se ${due} ${due === 1 ? "věta" : due < 5 ? "věty" : "vět"} z minula.`}</p>;
}

/** The server sends a few spare items beyond what fits in the time; the bar shows the planned count. */
function estimateTotal(r: Running) {
  if (r.practice) return r.items.length; // a practice set has no spares
  return r.items.length > 3 ? r.items.length - 3 : r.items.length;
}

function Overlay({ children }: { children: ReactNode }) {
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-paper">{children}</div>;
}
