import { expect, type Page } from "@playwright/test";

export const PASSWORD = process.env.E2E_APP_PASSWORD!;

const settingsDialog = (page: Page) => page.getByRole("dialog", { name: "Denní trénink" });

/** Opens the settings panel of the start screen (a click before hydration is lost, so it retries). */
export async function openSettings(page: Page) {
  const dialog = settingsDialog(page);
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Změnit délku, režim a zvuk" }).click();
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass();
}

export async function closeSettings(page: Page) {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) return;
  await dialog.getByRole("button", { name: "Hotovo" }).click();
  await expect(dialog).toBeHidden();
}

/**
 * Picks "Hlasem" / "Textem" until it reports checked (a click before hydration is lost). On the
 * start screen the choice is in the settings panel: it is opened and closed again.
 */
export async function chooseInput(page: Page, input: "Hlas" | "Text") {
  const button = page.getByRole("radio", { name: input === "Hlas" ? "Hlasem" : "Textem", exact: true });
  const inPanel = await page.getByRole("button", { name: "Změnit délku, režim a zvuk" }).isVisible();
  if (inPanel) await openSettings(page);
  await expect(async () => {
    await button.click();
    await expect(button).toHaveAttribute("aria-checked", "true", { timeout: 500 });
  }).toPass();
  if (inPanel) await closeSettings(page);
}

/** The progress bar ("Věta 3 z 8"). */
export const progress = (page: Page) => page.getByRole("img", { name: /^Věta \d+ z \d+$/ });

export type SessionItem = { id: string; prompt: string; reference_answers: string[] };

/** Starts a session; returns the items the server sent (for tests that need a reference answer). */
export async function startSession(
  page: Page,
  opts: { mode: "Rychlá odpověď" | "Bleskový překlad"; input: "Hlas" | "Text"; minutes?: 5 | 10 },
): Promise<SessionItem[]> {
  await page.goto("/");
  await chooseInput(page, opts.input);
  await openSettings(page);
  await page.getByRole("radio", { name: `${opts.minutes ?? 5} min` }).click();
  await page.getByRole("radio", { name: new RegExp(opts.mode) }).click();
  await closeSettings(page);
  const created = page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST");
  await page.getByRole("button", { name: /^Začít/ }).click();
  const items = ((await (await created).json()) as { items: SessionItem[] }).items;
  await expect(page.getByRole("img", { name: /^Věta 1 z \d+$/ })).toBeVisible();
  return items;
}

export const verdict = (page: Page) => page.getByText(/^(Splněno|Nesplněno)$/);

/** Types an answer and waits for the verdict. */
export async function answerText(page: Page, text: string) {
  const box = page.getByLabel("Tvoje odpověď anglicky");
  await box.click();
  await page.keyboard.type(text, { delay: 5 });
  await page.keyboard.press("Enter");
  await expect(verdict(page)).toBeVisible();
}

/** The sentence under "Řekni to takhle". */
export async function targetSentence(page: Page) {
  return (await page.getByTestId("target-sentence").textContent())!.trim();
}

/** Types "Řekni to takhle" into the repeat field (focused on its own) and checks it matched. */
export async function repeatText(page: Page) {
  const target = await targetSentence(page);
  await expect(page.getByLabel("Napiš tu větu")).toBeFocused();
  await page.keyboard.type(target, { delay: 2 });
  const checked = page.waitForResponse((r) => r.url().endsWith("/repeat"));
  await page.keyboard.press("Enter");
  expect(((await (await checked).json()) as { passed: boolean }).passed).toBe(true);
}

/**
 * The voice repeat: the target is read aloud and recording starts on its own. Space skips the
 * reading; Space again ends the recording (the looping fake mic never pauses).
 */
export async function repeatVoice(page: Page) {
  const done = page.getByRole("button", { name: "Ukončit nahrávání" });
  const listening = page.getByRole("button", { name: "Nahrát hned" });
  await expect(done.or(listening)).toBeVisible({ timeout: 15_000 });
  if (await listening.isVisible()) await page.keyboard.press("Space");
  await expect(done).toBeVisible();
  await page.waitForTimeout(1200);
  const checked = page.waitForResponse((r) => r.url().endsWith("/repeat"));
  await page.keyboard.press("Space");
  expect(((await (await checked).json()) as { passed: boolean }).passed).toBe(true);
}

/** The number of the item on screen (progress "Věta 3 z 8" → 3). Read it before answering. */
export async function itemNumber(page: Page) {
  return Number((await progress(page).getAttribute("aria-label"))!.match(/^Věta (\d+)/)![1]);
}

/**
 * Waits until item `from` is replaced by the next one or by the summary. With `click` it
 * presses "Další věta" first; without, the drill must move on by itself (after a matched
 * repeat or a correct, natural answer). Returns true when the summary is shown.
 */
export async function next(page: Page, from: number, opts: { click?: boolean } = {}) {
  if (opts.click) {
    const button = page.getByRole("button", { name: /^(Další věta|Dokončit session)$/ });
    await expect(button).toBeEnabled();
    await button.click();
  }
  const summary = page.getByRole("heading", { name: /z \d+ správně a včas/ });
  const nextItem = page.getByRole("img", { name: new RegExp(`^Věta ${from + 1} z \\d+$`) });
  await expect(summary.or(nextItem)).toBeVisible({ timeout: 15_000 });
  return summary.isVisible();
}
