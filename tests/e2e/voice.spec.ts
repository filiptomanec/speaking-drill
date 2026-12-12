import { expect, test } from "./fixtures";
import { next, repeatIfRequired, startSession } from "./helpers";

// A fake microphone plays tests/fixtures/answer.wav (see fixtures.ts); the server uses the
// fake transcriber (fixed sentence with word timings) and the fake grader.
test("a full spoken session: record → transcript → grade → feedback → repeat → next", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  let answered = 0;
  let done = false;
  while (!done && answered < 15) {
    await expect(page.getByText(/Poslouchám/)).toBeVisible();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
    await expect(page.getByText(/^(Splněno|Nesplněno)$/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/první slovo \d+,\d s/)).toBeVisible();
    await expect(page.getByText(/výplně 1/)).toBeVisible(); // the "um" in the fake transcript
    await repeatIfRequired(page, "voice");
    answered++;
    done = await next(page);
  }
  expect(done).toBe(true);
  await expect(page.getByText(/Tempo · medián/)).toBeVisible();
});

test("a quick-answer question is read aloud, then recording starts", async ({ page }) => {
  await startSession(page, { mode: "Rychlá odpověď", input: "Hlas" });
  // Speech synthesis may or may not be audible in headless Chromium; either way recording follows.
  await expect(page.getByText(/Poslouchám/)).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Space");
  await expect(page.getByText(/^(Splněno|Nesplněno)$/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Ukončit" }).click();
  await expect(page.getByRole("heading", { name: /správně a včas/ })).toBeVisible();
});
