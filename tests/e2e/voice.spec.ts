import { expect, test, usePageMic } from "./fixtures";
import { itemNumber, next, repeatVoice, startSession, verdict } from "./helpers";

// A fake microphone plays tests/fixtures/answer.wav (see fixtures.ts); the server uses the
// fake transcriber (fixed sentence with word timings) and the fake grader.
test("a full spoken session: record → grade → target read aloud → repeat records by itself → next", async ({ page }) => {
  // The fake transcript can only repeat his own sentence: "Moje" (after a pass "Jednoduchá" comes first).
  await page.addInitScript(() => localStorage.setItem("drill-settings-v1", JSON.stringify({ targetVersion: "own" })));
  await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  let answered = 0;
  let done = false;
  while (!done && answered < 15) {
    const n = await itemNumber(page);
    await expect(page.getByRole("button", { name: "Ukončit nahrávání" })).toBeVisible();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
    await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Řekni to takhle")).toBeVisible();
    if (answered === 0) {
      // Speed numbers are in the details (opening them stops the automatic steps).
      await page.getByRole("button", { name: "Podrobnosti" }).click();
      await expect(page.getByText(/první slovo -?\d+,\d s/)).toBeVisible();
      await expect(page.getByText(/výplně 1/)).toBeVisible(); // the "um" in the fake transcript
      await page.getByRole("button", { name: "Zavřít podrobnosti" }).click();
      await page.getByRole("button", { name: "Nahrát" }).click();
      await page.waitForTimeout(1200);
      await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
      await expect(page.getByText("Sedí", { exact: true })).toBeVisible();
      done = await next(page, n, { click: true });
    } else {
      await repeatVoice(page);
      done = await next(page, n);
    }
    answered++;
  }
  expect(done).toBe(true);
  await expect(page.getByText("Tempo", { exact: true })).toBeVisible();
});

test("the repeat ends by itself after a pause (fake mic: one sentence, then silence)", async ({ page }) => {
  await usePageMic(page, { perRecording: true });
  await page.addInitScript(() => localStorage.setItem("drill-settings-v1", JSON.stringify({ sounds: true, autoPlayTarget: false, autoRecordRepeat: true, targetVersion: "own" })));
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
  await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
  // Recording starts on its own; the sentence lasts ~3.9 s, then ~1.2 s of quiet ends it.
  await expect(page.getByRole("button", { name: "Ukončit nahrávání" })).toBeVisible();
  await expect(page.locator("[data-testid=ink-line]")).toHaveAttribute("data-shape", "recording");
  const checked = await page.waitForResponse((r) => r.url().endsWith("/repeat"), { timeout: 15_000 });
  expect(((await checked.json()) as { passed: boolean }).passed).toBe(true);
  // Earlier tests can leave a session with a single sentence: then it moves on to the summary.
  const after = items.length > 1 ? page.getByRole("img", { name: /^Věta 2 z \d+$/ }) : page.getByRole("heading", { name: /správně a včas/ });
  await expect(after).toBeVisible({ timeout: 15_000 }); // after the reading time of the sentence
});

test("a quick-answer question is read aloud, then recording starts", async ({ page }) => {
  await startSession(page, { mode: "Rychlá odpověď", input: "Hlas" });
  // Speech synthesis may or may not be audible in headless Chromium; either way recording follows.
  await expect(page.getByRole("button", { name: "Ukončit nahrávání" })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Space");
  await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Ukončit trénink" }).click();
  await expect(page.getByRole("heading", { name: /správně a včas/ })).toBeVisible();
});
