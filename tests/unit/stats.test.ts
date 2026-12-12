import { afterEach, describe, expect, it } from "vitest";
import { dayLabel, isoWeek, pragueMidnight, type StatAttempt, topErrors, weeklyStats, weekStart } from "@/lib/stats";
import type { Grade } from "@/lib/types";

const grade = (errors: Grade["errors"], avoided = false): Grade => ({
  meaning: "full",
  meaning_note_cs: "",
  errors,
  naturalness: "natural",
  minimal_correction: "",
  natural_simple: "",
  natural_idiomatic: "",
  phrase_to_remember: { phrase: "", explanation_cs: "" },
  avoided_hard_part: avoided,
  avoided_note_cs: "",
});

const a = (over: Partial<StatAttempt>): StatAttempt => ({
  created_at: "2026-12-09T10:00:00Z",
  mode: "translation",
  input_mode: "voice",
  is_new_item: true,
  passed: true,
  on_time: true,
  excluded: false,
  first_word_latency_ms: 1500,
  words_per_minute: 120,
  ms_per_reference_word: 900,
  total_time_ms: 5000,
  grade: null,
  ...over,
});

const NOW = new Date("2026-12-12T12:00:00Z"); // Saturday; week starts Mon 7 Dec

afterEach(() => {
  delete process.env.TZ;
});

describe("week boundaries (Europe/Prague)", () => {
  it("Monday 00:00 Prague is Sunday 23:00 UTC in winter and 22:00 UTC in summer", () => {
    expect(weekStart(NOW).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(weekStart(new Date("2026-07-15T12:00:00Z")).toISOString()).toBe("2026-07-12T22:00:00.000Z");
  });

  it("does not depend on the server time zone", () => {
    for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo", "Europe/Prague"]) {
      process.env.TZ = tz;
      expect(weekStart(NOW).toISOString()).toBe("2026-12-06T23:00:00.000Z");
      expect(dayLabel(weekStart(NOW))).toBe("7. 12.");
    }
  });

  it("an answer on Monday 00:30 Prague (Sunday in UTC) belongs to the new week", () => {
    process.env.TZ = "UTC";
    const late = a({ created_at: "2026-12-06T23:30:00Z" }); // Mon 7 Dec 00:30 Prague
    const sunday = a({ created_at: "2026-12-06T22:30:00Z" }); // Sun 6 Dec 23:30 Prague
    const weeks = weeklyStats([late, sunday], "voice", 2, NOW);
    expect(weeks[1].newN).toBe(1);
    expect(weeks[0].newN).toBe(1);
  });

  it("handles the DST change inside a week", () => {
    // DST ends Sun 25 Oct 2026; the week of 19 Oct is 7 days + 1 hour long.
    const start = weekStart(new Date("2026-10-21T12:00:00Z"));
    expect(start.toISOString()).toBe("2026-10-18T22:00:00.000Z");
    const next = weekStart(new Date("2026-10-27T12:00:00Z"));
    expect(next.toISOString()).toBe("2026-10-25T23:00:00.000Z");
    const weeks = weeklyStats([a({ created_at: "2026-10-25T22:30:00Z" })], "voice", 2, new Date("2026-10-27T12:00:00Z"));
    expect(weeks.map((w) => w.newN)).toEqual([1, 0]); // Sun 25 Oct 23:30 Prague is still the old week
  });

  it("ISO weeks across the year boundary use the Prague date", () => {
    expect(isoWeek(new Date("2026-12-28T10:00:00Z"))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(new Date("2027-01-04T10:00:00Z"))).toEqual({ year: 2027, week: 1 });
    // 3 Jan 2027 23:30 UTC is already Monday 4 Jan in Prague.
    process.env.TZ = "UTC";
    expect(isoWeek(new Date("2027-01-03T23:30:00Z"))).toEqual({ year: 2027, week: 1 });
    const weeks = weeklyStats([], "voice", 2, new Date("2027-01-05T12:00:00Z"));
    expect(weeks.map((w) => w.key)).toEqual(["2026-W53", "2027-W1"]);
  });

  it("pragueMidnight round-trips", () => {
    expect(pragueMidnight(2026, 3, 29).toISOString()).toBe("2026-03-28T23:00:00.000Z"); // DST starts that night
    expect(pragueMidnight(2026, 3, 30).toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });
});

describe("weeklyStats", () => {
  it("the rate uses new items only", () => {
    const weeks = weeklyStats(
      [a({}), a({ on_time: false }), a({ is_new_item: false, passed: false }), a({ is_new_item: false })],
      "voice",
      1,
      NOW,
    );
    expect(weeks[0]).toMatchObject({ newN: 2, newPassedOnTime: 1, rate: 0.5 });
  });

  it("keeps speaking and writing apart", () => {
    const list = [a({}), a({ input_mode: "text", passed: false })];
    expect(weeklyStats(list, "voice", 1, NOW)[0].rate).toBe(1);
    expect(weeklyStats(list, "text", 1, NOW)[0].rate).toBe(0);
  });

  it("skips excluded and ungraded attempts", () => {
    const weeks = weeklyStats([a({ excluded: true }), a({ passed: null, on_time: null })], "voice", 1, NOW);
    expect(weeks[0]).toMatchObject({ newN: 0, rate: null, latencyN: 0 });
  });

  it("speed medians come from passed answers only, per mode", () => {
    const list = [
      a({ mode: "quick_answer", first_word_latency_ms: 1000, words_per_minute: 100 }),
      a({ mode: "quick_answer", first_word_latency_ms: 3000, words_per_minute: 140 }),
      a({ mode: "quick_answer", passed: false, first_word_latency_ms: 9000, words_per_minute: 10 }),
      a({ mode: "translation", ms_per_reference_word: 800, words_per_minute: null, first_word_latency_ms: 50 }),
    ];
    const w = weeklyStats(list, "voice", 1, NOW)[0];
    expect(w).toMatchObject({ latencyMedian: 2000, latencyN: 2, wpmMedian: 120, wpmN: 2, msPerWordMedian: 800, msPerWordN: 1 });
  });

  it("speed medians ignore reviews of items seen before (regression: reviews made the trend look faster)", () => {
    const list = [
      a({ mode: "quick_answer", first_word_latency_ms: 3000, words_per_minute: 100 }),
      a({ mode: "quick_answer", is_new_item: false, first_word_latency_ms: 500, words_per_minute: 200 }),
      a({ mode: "translation", ms_per_reference_word: 1000 }),
      a({ mode: "translation", is_new_item: false, ms_per_reference_word: 300 }),
    ];
    const w = weeklyStats(list, "voice", 1, NOW)[0];
    expect(w).toMatchObject({ latencyMedian: 3000, latencyN: 1, msPerWordMedian: 1000, msPerWordN: 1, wpmN: 2 });
  });

  it("returns oldest week first with sample counts", () => {
    const weeks = weeklyStats([a({ created_at: "2026-11-25T10:00:00Z" })], "voice", 3, NOW);
    expect(weeks.map((x) => x.newN)).toEqual([1, 0, 0]);
    expect(weeks.map((x) => dayLabel(x.start))).toEqual(["23. 11.", "30. 11.", "7. 12."]);
  });
});

describe("topErrors", () => {
  const since = new Date("2026-12-01T00:00:00Z");
  const err = (category: Grade["errors"][number]["category"], severity: Grade["errors"][number]["severity"] = "noticeable") => ({
    span: "x",
    category,
    severity,
    correction: "y",
    explanation_cs: "",
  });

  it("counts non-cosmetic errors since a date, skipping excluded attempts", () => {
    const list = [
      a({ grade: grade([err("article"), err("article"), err("tense", "cosmetic")]) }),
      a({ grade: grade([err("preposition"), err("article")], true) }),
      a({ grade: grade([err("tense")]), excluded: true }),
      a({ grade: grade([err("tense")]), created_at: "2026-11-20T10:00:00Z" }),
    ];
    expect(topErrors(list, since)).toEqual({ errors: [["article", 3], ["preposition", 1]], avoided: 1 });
  });

  it("limits the list", () => {
    const list = [a({ grade: grade([err("article"), err("tense"), err("czechism"), err("other")]) })];
    expect(topErrors(list, since, 2).errors).toHaveLength(2);
  });
});
