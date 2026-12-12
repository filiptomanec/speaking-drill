import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { answerText, itemNumber, next, repeatText, repeatVoice, startSession, verdict } from "./helpers";

// During a session the earlier sentences can be looked at again (back arrow or a finished
// segment of the progress): only read, nothing recorded, graded or sent. The current sentence
// waits exactly as it was; the session clock stands meanwhile.

const reviewTitle = (page: Page) => page.getByText(/^Věta \d+ z \d+ · prohlížíš$/);
/** Seconds left on the session clock. */
const clock = async (page: Page) => {
  const [m, s] = (await page
    .getByLabel(/^Zbývá/)
    .first()
    .getAttribute("aria-label"))!
    .replace("Zbývá ", "")
    .split(":");
  return Number(m) * 60 + Number(s);
};

/** Every request that would change something on the server, from now on. */
function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && !r.url().includes("/api/client-log") && !r.url().includes("/api/tts")) writes.push(r.url());
  });
  return writes;
}

test("text: back two sentences and forward, then on with the current one exactly as it was left", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 }); // the narrowest phone we fit
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  test.skip(items.length < 3, "needs three sentences");
  await expect(page.getByRole("button", { name: "Předchozí věta" })).toBeDisabled();

  // 1: the exact reference → Splněno, and the result stays long enough to read; a tap stops it.
  await answerText(page, items[0].reference_answers[0]);
  const ring = page.getByTestId("countdown-ring");
  await expect(ring).toBeVisible();
  const ringMs = Number((await ring.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--ring-ms"))).replace("ms", ""));
  expect(ringMs).toBeGreaterThanOrEqual(2500);
  await page.getByText("Splněno").click();
  await expect(ring).toHaveCount(0);
  await page.waitForTimeout(ringMs + 500);
  expect(await itemNumber(page)).toBe(1);
  await next(page, 1, { click: true });

  // 2: a failed answer, repeated → moves on by itself.
  await answerText(page, "no idea");
  await repeatText(page);
  await next(page, 2);

  // 3: half an answer, then look back.
  await page.getByLabel("Tvoje odpověď anglicky").fill("We half");
  const writes = watchWrites(page);

  await page.getByRole("button", { name: "Předchozí věta" }).click();
  await expect(reviewTitle(page)).toHaveText(/^Věta 2 z \d+ · prohlížíš$/);
  const before = await clock(page);
  await expect(page.getByText(items[1].prompt)).toBeVisible();
  await expect(verdict(page)).toHaveText("Nesplněno");
  await expect(page.getByText("Řekni to takhle")).toBeVisible();
  // Nothing to record or type here.
  await expect(page.getByLabel("Napiš tu větu")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Nahrát/ })).toHaveCount(0);
  await page.waitForTimeout(2500);
  expect(await clock(page)).toBe(before); // the clock stands

  await page.getByRole("button", { name: "Předchozí věta" }).click();
  await expect(reviewTitle(page)).toHaveText(/^Věta 1 z/);
  await expect(verdict(page)).toHaveText("Splněno");
  await expect(page.getByRole("button", { name: "Předchozí věta" })).toBeDisabled();
  // Nothing sticks out of a 360 px screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (const el of await page.locator("main p, main button, header button").all()) {
    if (!(await el.isVisible())) continue;
    const b = (await el.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(360);
  }

  await page.getByRole("button", { name: "Následující" }).click();
  await expect(reviewTitle(page)).toHaveText(/^Věta 2 z/);
  await page.getByRole("button", { name: "Prohlédnout větu 1" }).click();
  await expect(reviewTitle(page)).toHaveText(/^Věta 1 z/);

  await page.getByRole("button", { name: "Zpět na větu 3" }).click();
  await expect(reviewTitle(page)).toHaveCount(0);
  await expect(page.getByLabel("Tvoje odpověď anglicky")).toHaveValue("We half");
  expect(writes).toEqual([]);
  // The clock goes on from where it stood.
  expect(before - (await clock(page))).toBeLessThanOrEqual(1);
  await page.getByLabel("Tvoje odpověď anglicky").press("End");
  await page.keyboard.type(" a sentence about the release", { delay: 2 });
  await page.keyboard.press("Enter");
  await expect(verdict(page)).toBeVisible();
});

test("voice: back while recording asks first; the recording is thrown away unsent and starts again on return", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the fake microphone is Chromium-only");
  // The fake transcript can only repeat his own sentence.
  await page.addInitScript(() => localStorage.setItem("drill-settings-v1", JSON.stringify({ targetVersion: "own" })));
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  test.skip(items.length < 2, "needs two sentences");
  const done = page.getByRole("button", { name: "Ukončit nahrávání" });

  await expect(done).toBeVisible();
  await page.waitForTimeout(1500);
  await done.click();
  await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
  await repeatVoice(page);
  await next(page, 1);

  // 2: recording runs → back asks first.
  await expect(done).toBeVisible();
  const writes = watchWrites(page);
  await page.getByRole("button", { name: "Předchozí věta" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Nahrávání se zahodí.");
  await ask.getByRole("button", { name: "Nahrávat dál" }).click();
  await expect(ask).toHaveCount(0);
  await expect(done).toBeVisible();

  await page.getByRole("button", { name: "Prohlédnout větu 1" }).click();
  await page.getByRole("button", { name: "Zahodit a vrátit se" }).click();
  await expect(reviewTitle(page)).toHaveText(/^Věta 1 z/);
  await expect(page.getByText("Řekni to takhle")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(writes).toEqual([]);

  await page.getByRole("button", { name: "Zpět na větu 2" }).click();
  await expect(done).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/attempts") && r.method() === "POST");
  await done.click();
  // Its speed won't count: he saw other results meanwhile.
  expect(((await sent).postDataJSON() as { retried: boolean }).retried).toBe(true);
  await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
});
