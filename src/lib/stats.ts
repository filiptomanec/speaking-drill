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

export const STATS_TIME_ZONE = "Europe/Prague";

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: STATS_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
  weekday: "short",
});
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Calendar date and time of an instant in Prague. */
export function pragueParts(d: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
    /** 0 = Monday … 6 = Sunday */
    weekdayMon0: WEEKDAYS.indexOf(p.weekday),
  };
}

/** The instant of 00:00 Prague time on a Prague calendar date. */
export function pragueMidnight(year: number, month: number, day: number) {
  const asUtc = Date.UTC(year, month - 1, day);
  let t = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = pragueParts(new Date(t));
    const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
    t = asUtc - offset;
  }
  return new Date(t);
}

/** Monday 00:00 in Europe/Prague of the week containing `d` (independent of the server time zone). */
export function weekStart(d: Date) {
  const p = pragueParts(d);
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - p.weekdayMon0));
  return pragueMidnight(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

/** Monday 00:00 Prague, `weeks` weeks after the Monday `start` (DST-safe). */
function addWeeks(start: Date, weeks: number) {
  return weekStart(new Date(start.getTime() + weeks * 7 * 86400000 + 12 * 3600000));
}

/** ISO week of a Prague calendar date. */
export function isoWeek(d: Date) {
  const p = pragueParts(d);
  const t = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: t.getUTCFullYear(), week };
}

/** "7. 12." for the Prague date of an instant. */
export function dayLabel(d: Date) {
  const p = pragueParts(d);
  return `${p.day}. ${p.month}.`;
}

export function weeklyStats(attempts: StatAttempt[], inputMode: "voice" | "text", weeks = 8, now = new Date()) {
  const valid = attempts.filter((a) => !a.excluded && a.passed !== null && a.input_mode === inputMode);
  const out: WeekStat[] = [];
  const thisWeek = weekStart(now);
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addWeeks(thisWeek, -i);
    const end = addWeeks(start, 1);
    const inWeek = valid.filter((a) => {
      const t = new Date(a.created_at);
      return t >= start && t < end;
    });
    const fresh = inWeek.filter((a) => a.is_new_item);
    // Speed: passed answers to new items only. A review of a seen item (reference already
    // known) would make the trend look faster than the user really is.
    const passed = fresh.filter((a) => a.passed);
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
