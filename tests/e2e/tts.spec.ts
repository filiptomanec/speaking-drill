import type { Page, Request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { answerText, startSession, verdict } from "./helpers";

// Reading aloud comes from POST /api/tts (a short silent WAV with E2E fakes) and falls back to
// the browser's speech synthesis when the server or play() fails. Runs in Chromium and WebKit.

/** Texts sent to /api/tts, in order. */
function ttsRequests(page: Page) {
  const texts: string[] = [];
  page.on("request", (r: Request) => {
    if (r.url().endsWith("/api/tts") && r.method() === "POST") texts.push((r.postDataJSON() as { text: string }).text);
  });
  return texts;
}

async function playTargetAndWait(page: Page) {
  await expect(verdict(page)).toHaveText("Nesplněno");
  await page.getByLabel("Napiš tu větu").blur();
  await page.getByRole("button", { name: "Přehrát větu" }).click();
  // Playing: the button stops it; when the voice ends it is the play button again.
  await expect(page.getByRole("button", { name: "Přehrát větu" })).toBeVisible({ timeout: 15_000 });
}

test("the target is read with the server voice", async ({ page }) => {
  const texts = ttsRequests(page);
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await answerText(page, "no idea");
  const target = (await page.getByTestId("target-sentence").textContent())!.trim();
  await playTargetAndWait(page);
  expect(texts).toContain(target);
});

test("a refused play() falls back to the browser voice and the screen does not get stuck", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  const texts = ttsRequests(page);
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await answerText(page, "no idea");
  await playTargetAndWait(page);
  expect(texts.length).toBeGreaterThan(0);
});

test("a server that cannot make the voice falls back as well", async ({ page }) => {
  await page.route("**/api/tts", (route) => route.fulfill({ status: 503, json: { error: "limit" } }));
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await answerText(page, "no idea");
  await playTargetAndWait(page);
});

test("voice: the next question and the target are made ahead of time", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the fake microphone is Chromium-only");
  const texts = ttsRequests(page);
  const items = await startSession(page, { mode: "Rychlá odpověď", input: "Hlas" });
  const stop = page.getByRole("button", { name: "Ukončit nahrávání" });
  await expect(stop).toBeVisible({ timeout: 30_000 });
  expect(texts[0]).toBe(items[0].prompt); // the question itself
  // While he answers the first question, the second one's voice is already being made.
  await expect.poll(() => texts.includes(items[1].prompt)).toBe(true);
  await page.waitForTimeout(1200);
  await stop.click();
  await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
  const target = page.getByTestId("target-sentence");
  if (await target.count()) {
    const sentence = (await target.textContent())!.trim();
    await expect.poll(() => texts.includes(sentence)).toBe(true);
  }
});
