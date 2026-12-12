import { median } from "./metrics";
import type { Grade } from "./types";

export type StatAttempt = {
  created_at: string;
  mode: "quick_answer" | "translation";
  input_mode: "voice" | "text";
  is_new_item: boolean;
  passed: boolean | null;
  on_time: boolean | null;
  excluded: boolean;
  first_word_latency_ms: number | null;
  words_per_minute: number | null;
  ms_per_reference_word: number | null;
  total_time_ms: number | null;
  grade: Grade | null;
};

export type WeekStat = {
  key: string; // e.g. 2026-W50
  label: string; // t50
  start: Date;
  newN: number;
  newPassedOnTime: number;
  rate: number | null; // 0..1
  latencyMedian: number | null; // quick answer first word (voice) / first key (text)
  latencyN: number;
  wpmMedian: number | null;
  wpmN: number;
  msPerWordMedian: number | null; // translation
  msPerWordN: number;
};

/** Monday 00:00 (Europe/Prague is close enough to local time for a weekly view). */
export function weekStart(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day);
  return x;
}

export function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: t.getUTCFullYear(), week };
}

export function weeklyStats(attempts: StatAttempt[], inputMode: "voice" | "text", weeks = 8, now = new Date()) {
  const valid = attempts.filter((a) => !a.excluded && a.passed !== null && a.input_mode === inputMode);
  const out: WeekStat[] = [];
  const thisWeek = weekStart(now);
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(thisWeek);
    start.setDate(start.getDate() - i * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const inWeek = valid.filter((a) => {
      const t = new Date(a.created_at);
      return t >= start && t < end;
    });
    const fresh = inWeek.filter((a) => a.is_new_item);
    const passed = inWeek.filter((a) => a.passed);
    const lat = passed
      .filter((a) => a.mode === "quick_answer")
      .map((a) => a.first_word_latency_ms)
      .filter((x): x is number => x != null && x > 0);
    const wpm = passed.map((a) => Number(a.words_per_minute)).filter((x) => Number.isFinite(x) && x > 0);
    const mpw = passed
      .filter((a) => a.mode === "translation")
      .map((a) => a.ms_per_reference_word)
      .filter((x): x is number => x != null && x > 0);
    const { year, week } = isoWeek(start);
    out.push({
      key: `${year}-W${week}`,
      label: `t${week}`,
      start,
      newN: fresh.length,
      newPassedOnTime: fresh.filter((a) => a.passed && a.on_time).length,
      rate: fresh.length ? fresh.filter((a) => a.passed && a.on_time).length / fresh.length : null,
      latencyMedian: median(lat),
      latencyN: lat.length,
      wpmMedian: median(wpm),
      wpmN: wpm.length,
      msPerWordMedian: median(mpw),
      msPerWordN: mpw.length,
    });
  }
  return out;
}

export const ERROR_LABELS: Record<string, string> = {
  article: "členy",
  tense: "časy",
  preposition: "předložky",
  word_order: "slovosled",
  agreement: "shoda",
  wrong_word: "špatné slovo",
  collocation: "kolokace",
  czechism: "čechismy",
  missing_word: "chybějící slovo",
  other: "ostatní",
};

export function topErrors(attempts: StatAttempt[], since: Date, limit = 3) {
  const counts = new Map<string, number>();
  let avoided = 0;
  for (const a of attempts) {
    if (a.excluded || !a.grade || new Date(a.created_at) < since) continue;
    if (a.grade.avoided_hard_part) avoided++;
    for (const e of a.grade.errors ?? []) {
      if (e.severity === "cosmetic") continue;
      counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    }
  }
  return {
    errors: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit),
    avoided,
  };
}

export function formatSeconds(ms: number | null, digits = 1) {
  if (ms == null) return "–";
  return `${(ms / 1000).toFixed(digits).replace(".", ",")} s`;
}

export function formatPct(rate: number | null) {
  if (rate == null) return "–";
  return `${Math.round(rate * 100)}`;
}
