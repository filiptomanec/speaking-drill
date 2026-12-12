import { expect, test } from "./fixtures";
import { answerText, startSession } from "./helpers";

test("a failed grading can be retried", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  const box = page.getByLabel("Tvoje odpověď anglicky");
  await box.click();
  await page.keyboard.type(`We need more time for the release [fail-once] ${Date.now()}`);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Hodnocení se nepovedlo")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Hodnocení selhalo");
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await expect(page.getByText("Splněno", { exact: true })).toBeVisible();
});

test("Nesouhlasím asks for a second opinion", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  const box = page.getByLabel("Tvoje odpověď anglicky");
  await box.click();
  await page.keyboard.type("no idea");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Nesplněno", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await page.getByRole("dialog", { name: "Podrobnosti" }).getByRole("button", { name: "Nesouhlasím" }).click();
  // The sheet closes so the new verdict is seen being drawn.
  await expect(page.getByText("Druhý názor (silnější model).")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Splněno", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await expect(page.getByRole("button", { name: "Posouzeno znovu" })).toBeDisabled();
});

test("the daily limit is reported and the item can be retried or skipped", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await page.route("**/api/attempts", (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "Denní limit hodnocení (300) je vyčerpaný." }) }),
  );
  const box = page.getByLabel("Tvoje odpověď anglicky");
  await box.click();
  await page.keyboard.type("We need more time");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Denní limit hodnocení (300) je vyčerpaný.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Přeskočit" })).toBeVisible();
  await page.unroute("**/api/attempts");
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await answerText(page, "We need more time for the release, sorry");
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await expect(page.getByText("Opakovaný pokus: rychlost se do statistik nepočítá.")).toBeVisible();
});

test("an empty transcript asks to record again", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  await page.route("**/api/transcribe", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ text: "", words: [] }) }));
  await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
  await expect(page.getByRole("status")).toContainText("Nic jsem neslyšel");
  await page.unroute("**/api/transcribe");
  await page.getByRole("button", { name: "Nahrát znovu" }).click();
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
  await expect(page.getByText(/^(Splněno|Nesplněno)$/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await expect(page.getByText("Opakovaný pokus: rychlost se do statistik nepočítá.")).toBeVisible();
});

test("Tohle jsem neřekl removes the attempt", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Hlas" });
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Ukončit nahrávání" }).click();
  await expect(page.getByText(/^(Splněno|Nesplněno)$/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await page.getByRole("button", { name: "Tohle jsem neřekl" }).click();
  await expect(page.getByText("Vyřazeno", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Další věta|Dokončit session/ })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Nahrát znovu" })).toBeVisible();
});
