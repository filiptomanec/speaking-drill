import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { answerText, itemNumber, next, repeatText, startSession, targetSentence } from "./helpers";

// "Moje · Jednoduchá" next to "Řekni to takhle": his corrected sentence or the item's simple
// prewritten one (its first reference answer). The fake grader fails three words or fewer,
// passes a longer answer with errors (target = the answer) and passes the exact reference cleanly.

const versionSwitch = (page: Page) => page.getByRole("radiogroup", { name: "Verze věty" });
const checked = (page: Page) => versionSwitch(page).getByRole("radio", { checked: true });
const LONG = "We should move the data fetching into a custom hook before the release";

test("the default follows the verdict; a switch by hand is kept for the next sentences", async ({ page }) => {
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  let n = await itemNumber(page);

  // Nesplněno: his own sentence first.
  await answerText(page, "no idea");
  await expect(checked(page)).toHaveText("Moje");
  expect(await targetSentence(page)).toBe("no idea");
  await repeatText(page);
  if (await next(page, n)) test.skip(true, "a one-sentence session");

  // Splněno: the simple one first, and the repeat is checked against it.
  n = await itemNumber(page);
  await answerText(page, LONG);
  await expect(checked(page)).toHaveText("Jednoduchá");
  expect(await targetSentence(page)).toBe(items[n - 1].reference_answers[0].trim());

  // By hand: Moje, which stays for the next sentence even after a pass.
  await versionSwitch(page).getByRole("radio", { name: "Moje" }).click();
  expect(await targetSentence(page)).toBe(LONG);
  await page.getByLabel("Napiš tu větu").click();
  await repeatText(page);
  // Touching the switch stopped the automatic move on: on by hand.
  if (await next(page, n, { click: true })) return;
  await answerText(page, LONG);
  await expect(checked(page)).toHaveText("Moje");
});

test("the sentence changes in place: nothing moves, and the repeat goes against the one shown", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 }); // the narrowest phone we fit
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  const n = await itemNumber(page);
  await answerText(page, "no idea");
  await expect(checked(page)).toHaveText("Moje");
  const field = page.getByLabel("Napiš tu větu");
  await page.waitForTimeout(1500); // the screen's own entrance motion is over
  const before = { scroll: await page.evaluate(() => window.scrollY), field: (await field.boundingBox())!.y };

  // The switch sits in the heading line, inside the screen, with no label cut off.
  const box = (await versionSwitch(page).boundingBox())!;
  const heading = (await page.getByText("Řekni to takhle").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(360 - 16);
  expect(Math.abs(box.y + box.height / 2 - (heading.y + heading.height / 2))).toBeLessThan(6);
  for (const r of await versionSwitch(page).getByRole("radio").all()) {
    expect(await r.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }

  await versionSwitch(page).getByRole("radio", { name: "Jednoduchá" }).click();
  const simple = items[n - 1].reference_answers[0].trim();
  expect(await targetSentence(page)).toBe(simple);
  await page.waitForTimeout(300); // after the swap animation
  expect(await page.evaluate(() => window.scrollY)).toBe(before.scroll);
  expect((await field.boundingBox())!.y).toBe(before.field);

  const checkedRepeat = page.waitForRequest((r) => r.url().endsWith("/repeat"));
  await field.click();
  await repeatText(page);
  expect((await checkedRepeat).postDataJSON()).toMatchObject({ target: simple });
  await expect(page.getByTestId("target-sentence")).toHaveAttribute("data-state", "ok");
});

test("no switch when his answer is the simple sentence itself", async ({ page }) => {
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await answerText(page, items[0].reference_answers[0]);
  await expect(page.getByText("Splněno", { exact: true })).toBeVisible();
  await expect(versionSwitch(page)).toHaveCount(0);
  await expect(page.getByText("Řekni to takhle")).toHaveCount(0);
});
