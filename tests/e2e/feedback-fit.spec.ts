import type { Page, Route } from "@playwright/test";
import { expect, test } from "./fixtures";
import { startSession, verdict } from "./helpers";

// The default result screen must fit one phone screen, main button included, with no scrolling.
// The grade is the worst realistic case from a real iPhone screenshot: a long answer, part of
// the message missing, a long fix and two short ones, a two-line target.
const SAID = "Most users' fix in few hours and we are rollback the release right now because of the crash";
const GRADE = {
  meaning: "partial",
  meaning_note_cs: "Chybí, že většina uživatelů není zasažená",
  errors: [
    { span: "Most users' fix", category: "missing_word", severity: "blocks_understanding", correction: "Most users aren't affected, and the fix", explanation_cs: "Chybí část sdělení." },
    { span: "few", category: "article", severity: "noticeable", correction: "a few", explanation_cs: "Few = málo, a few = pár." },
    { span: "are rollback", category: "tense", severity: "noticeable", correction: "are rolling back", explanation_cs: "Průběhový čas." },
  ],
  naturalness: "awkward",
  target_sentence: "Most users aren't affected, and the fix will be ready in a few hours. We're rolling back the release now because of the crash.",
  natural_idiomatic: "Most users are fine; we're rolling back now and the fix should land in a few hours.",
  phrase_to_remember: { phrase: "roll back the release", explanation_cs: "Vrátit release." },
  avoided_hard_part: false,
  avoided_note_cs: "",
};

async function worstCaseGrade(page: Page) {
  // Voice: the transcript is the same long answer.
  await page.route("**/api/transcribe", (route) =>
    route.fulfill({
      json: {
        text: SAID,
        words: SAID.split(" ").map((word, i) => ({ word, start: 0.6 + i * 0.35, end: 0.9 + i * 0.35, confidence: 0.95 })),
        durationSec: 7,
        provider: "fake",
      },
    }),
  );
  await page.route("**/api/attempts", async (route: Route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, grade: GRADE, passed: false, onTime: false } });
  });
}

async function expectFitsScreen(page: Page) {
  const primary = page.locator("button[data-primary]").first();
  await expect(primary).toBeVisible();
  const m = await page.evaluate(() => {
    // The drill runs in a fixed full-screen layer that scrolls on its own.
    const doc = document.querySelector("button[data-primary]")!.closest(".overflow-y-auto") ?? document.documentElement;
    const buttons = [...document.querySelectorAll("button[data-primary]")].map((b) => b.getBoundingClientRect().bottom);
    // Ruby corrections must not overlap each other or the text of the line above.
    const said = [...document.querySelectorAll("p")].find((p) => p.previousElementSibling?.textContent?.match(/^(Řekl|Napsal) jsi$/));
    const rts = [...(said?.querySelectorAll("rt") ?? [])].map((r) => r.getBoundingClientRect());
    const text: DOMRect[] = [];
    const walker = document.createTreeWalker(said!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      // Ruby text itself, and words only a screen reader gets ("přeškrtnuto:"), are not in the way.
      if (n.parentElement?.closest("rt, .sr-only")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      text.push(...range.getClientRects());
    }
    const hit = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const overlaps = rts.flatMap((r, i) => [...rts.slice(i + 1), ...text].filter((o) => hit(r, o)).map(() => i));
    return { scrollX: doc.scrollWidth, width: doc.clientWidth, scroll: doc.scrollHeight, height: Math.min(window.innerHeight, doc.clientHeight), buttons, rts: rts.length, overlaps: overlaps.length };
  });
  // The two worst mistakes are shown: the long fix only struck out, the short one ("a few") above.
  expect(m.rts).toBe(1);
  expect(m.overlaps).toBe(0);
  expect(m.scrollX, "no sideways scrolling").toBeLessThanOrEqual(m.width);
  for (const bottom of m.buttons) expect(bottom).toBeLessThanOrEqual(m.height);
  expect(m.scroll, `page is ${m.scroll}px tall on a ${m.height}px screen`).toBeLessThanOrEqual(m.height + 1);
}

const PHONES = [
  { name: "iPhone 15 Safari", width: 393, height: 659 },
  { name: "iPhone SE app", width: 375, height: 647 },
  { name: "small Android", width: 360, height: 640 },
];

for (const phone of PHONES) {
  test(`the default result fits one ${phone.name} screen (${phone.width}×${phone.height})`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: phone.width, height: phone.height });
    await worstCaseGrade(page);
    const voice = browserName === "chromium"; // fake microphone: the busiest screen (two buttons)
    await page.addInitScript(() => localStorage.setItem("drill-settings-v1", JSON.stringify({ sounds: false, autoPlayTarget: false, autoRecordRepeat: false })));
    const items = await startSession(page, { mode: "Rychlá odpověď", input: voice ? "Hlas" : "Text" });
    if (voice) {
      await expect(page.getByRole("button", { name: "Ukončit nahrávání" })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
    } else {
      const box = page.getByLabel("Tvoje odpověď anglicky");
      await box.fill(SAID);
      await box.press("Enter");
    }
    await expect(verdict(page)).toHaveText("Nesplněno", { timeout: 20_000 });
    if (!voice) await page.getByLabel("Napiš tu větu").blur(); // the on-screen keyboard is not part of the layout
    // What he answered to is on screen; the tip and details are not.
    await expect(page.getByText(items[0].prompt)).toBeVisible();
    await expect(page.getByText("Zapamatuj si")).toHaveCount(0);
    await expect(page.getByText(/první slovo|první úhoz/)).toHaveCount(0);
    if (process.env.FIT_SHOTS) await page.waitForTimeout(1600); // strikes and fixes drawn
    if (process.env.FIT_SHOTS) await page.screenshot({ path: `${process.env.FIT_SHOTS}/${browserName}-${phone.width}x${phone.height}.png`, fullPage: false });
    await expectFitsScreen(page);
  });
}
