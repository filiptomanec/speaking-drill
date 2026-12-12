import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { focusFewNow, focusIdleNow, focusNow } from "./fixture-data";
import { chooseInput } from "./helpers";

// "Na co se zaměřit" on the stats page, over the seeded week (fixture-data.ts) seen as of a fixed
// moment (?now=, local tests only). The model is the local fake: the counted points show at once,
// its cards replace them after it has run (after the response).

const focus = (page: Page) => page.getByTestId("focus");
const cards = (page: Page) => page.getByTestId("focus-card");
const open = (page: Page, now: Date, input?: "text") => page.goto(`/stats?now=${encodeURIComponent(now.toISOString())}${input ? "&input=text" : ""}`);

test.use({ viewport: { width: 360, height: 780 } });

test("cards with his own mistakes, a rule and Procvičit; the AI version follows", async ({ page }) => {
  await open(page, focusNow());
  await expect(focus(page)).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("focus-meta")).toHaveText("Posledních 7 dní · 24 odpovědí");
  await expect(cards(page)).toHaveCount(3);
  // The most frequent mistake leads, struck through, with its correction.
  const first = cards(page).first();
  await expect(first).toContainText("in few hours");
  await expect(first).toContainText("in a few hours");
  await expect(first.getByTestId("focus-rule")).toBeVisible();
  await expect(first.getByRole("link", { name: "Procvičit" })).toBeVisible();
  // This month's AI spend, quietly under the rows.
  await expect(page.getByTestId("focus-budget")).toHaveText(/^Tipy od AI: \d+,\d{2} z 2 USD tento měsíc$/);
  // Nothing sticks out of a phone screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // The fake model ran after the first response: its cards and summary replace the counted ones.
  await expect(async () => {
    await page.reload();
    await expect(focus(page)).toHaveAttribute("data-source", "ai", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(cards(page).first()).toContainText("Téma article");
  await expect(cards(page).first()).toContainText("in a few hours"); // still his real mistake
  await expect(cards(page).first().getByTestId("focus-rule")).toContainText("pravidlo od AI");
  await page.getByTestId("focus-summary").locator("summary").click();
  await expect(page.getByText("Shrnutí týdne od testovací AI.")).toBeVisible();
});

test("collapsed rows: repeated fixes, avoided phrases, weaker situations", async ({ page }) => {
  await open(page, focusNow());
  const fixes = page.getByTestId("focus-fixes");
  await expect(fixes.locator("summary")).toContainText("Používáš, ale špatně");
  await expect(fixes.getByText("until tomorrow")).toBeHidden();
  await fixes.locator("summary").click();
  await expect(fixes.getByText("until tomorrow")).toBeVisible();
  await expect(fixes).toContainText("4×"); // in few hours

  const avoid = page.getByTestId("focus-avoid");
  await expect(avoid.locator("summary")).toContainText("7 z 24");
  await avoid.locator("summary").click();
  await expect(avoid).toContainText("Cílovou frázi věty jsi použil v 7 z 24 odpovědí.");
  await expect(avoid.getByRole("link", { name: /Procvičit fráze/ })).toBeVisible();

  await page.getByTestId("focus-situations").locator("summary").click();
  await expect(page.getByTestId("focus-situations")).toContainText(/\d z \d/);
});

test("Procvičit starts a set of exactly those sentences, without a time limit", async ({ page }) => {
  await open(page, focusNow());
  const link = cards(page).first().getByRole("link", { name: "Procvičit" });
  const href = (await link.getAttribute("href"))!;
  const ids = new URL(href, "http://x").searchParams.get("items")!.split(",");
  expect(ids.length).toBeGreaterThanOrEqual(4); // the four sentences with "in few hours" at least
  expect(ids.length).toBeLessThanOrEqual(8);
  await link.click();

  await expect(page.getByText(/^Procvičuješ: /)).toBeVisible();
  await chooseInput(page, "Text");
  const created = page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST");
  await page.getByRole("button", { name: new RegExp(`^Začít · ${ids.length} vět`) }).click();
  const res = await created;
  expect(JSON.parse(res.request().postData()!)).toEqual({ itemIds: ids, inputMode: "text" });
  expect(((await res.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toEqual(ids);

  await expect(page.getByRole("img", { name: `Věta 1 z ${ids.length}` })).toBeVisible();
  await expect(page.getByText(/^Procvičuješ: /)).toBeVisible();
  await expect(page.getByLabel(`Zbývá ${ids.length} vět`)).toBeVisible();
  // The address is plain again: a reload is the normal start screen.
  expect(new URL(page.url()).search).toBe("");
});

test("a week without practice: his last week, marked as such", async ({ page }) => {
  await open(page, focusIdleNow());
  await expect(focus(page)).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("focus-meta")).toContainText("· 24 odpovědí");
  await expect(page.getByTestId("focus-meta")).not.toContainText("Posledních 7 dní");
  await expect(focus(page)).toContainText("Posledních 7 dní jsi necvičil.");
  await expect(cards(page)).toHaveCount(3);
});

test("too few answers: the count towards 20, no cards", async ({ page }) => {
  await open(page, focusFewNow(), "text");
  await expect(focus(page)).toHaveAttribute("data-state", "few");
  await expect(page.getByTestId("focus-meta")).toHaveText("Zatím 2 odpovědi");
  await expect(focus(page)).toContainText("2 z 20");
  await expect(cards(page)).toHaveCount(0);
});
