import { expect, type Page } from "@playwright/test";

export const PASSWORD = process.env.E2E_APP_PASSWORD!;

/** Clicks the input-mode toggle until it reports pressed (a click before hydration is lost). */
export async function chooseInput(page: Page, input: "Hlas" | "Text") {
  const button = page.getByRole("button", { name: input, exact: true });
  await expect(async () => {
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 500 });
  }).toPass();
}

export async function startSession(page: Page, opts: { mode: "Rychlá odpověď" | "Bleskový překlad"; input: "Hlas" | "Text"; minutes?: 5 | 10 }) {
  await page.goto("/");
  await chooseInput(page, opts.input);
  await page.getByRole("radio", { name: `${opts.minutes ?? 5} min` }).click();
  await page.getByRole("radio", { name: new RegExp(opts.mode) }).click();
  await page.getByRole("button", { name: /^Začít/ }).click();
  await expect(page.getByText(/1 ze \d+ · zbývá/)).toBeVisible();
}

/** Answers the current item in text mode and, if asked, types the corrected sentence. */
export async function answerText(page: Page, text: string) {
  const box = page.getByLabel("Tvoje odpověď anglicky");
  await box.click();
  await page.keyboard.type(text, { delay: 5 });
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^(Splněno|Nesplněno)$/)).toBeVisible();
  await repeatIfRequired(page, "text");
}

export async function repeatIfRequired(page: Page, input: "text" | "voice") {
  if (!(await page.getByText("Teď to řekni správně").isVisible())) return;
  if (input === "text") {
    const target = (await page.getByText("Teď to řekni správně").locator("xpath=following-sibling::p[1]").textContent())!;
    await page.getByLabel("Napiš opravenou větu").fill(target);
    await page.getByRole("button", { name: "Zkontrolovat" }).click();
  } else {
    await page.getByRole("button", { name: "Řekni to znovu, správně" }).click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Hotovo ■" }).click();
  }
  await expect(page.getByText("✓ Sedí.")).toBeVisible();
}

/** Clicks through to the next item or the summary; returns true when the summary is shown. */
export async function next(page: Page) {
  const button = page.getByRole("button", { name: /^(Další věta →|Dokončit session)$/ });
  await expect(button).toBeEnabled();
  const finishing = (await button.textContent())?.includes("Dokončit");
  await button.click();
  if (finishing) {
    await expect(page.getByRole("heading", { name: /z \d+ správně a včas/ })).toBeVisible();
    return true;
  }
  return false;
}
