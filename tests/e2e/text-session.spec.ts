import { expect, test } from "./fixtures";
import { answerText, itemNumber, next, repeatText, startSession, verdict } from "./helpers";

for (const mode of ["Bleskový překlad", "Rychlá odpověď"] as const) {
  test(`a full written session: ${mode}`, async ({ page }) => {
    await startSession(page, { mode, input: "Text" });
    let answered = 0;
    let done = false;
    while (!done && answered < 15) {
      const n = await itemNumber(page);
      await answerText(page, "We should um move the data fetching into a custom hook before the release");
      // One target sentence up front; the example and variants only under Podrobnosti.
      await expect(page.getByText("Řekni to takhle")).toBeVisible();
      await expect(page.getByText("Jak by to řekl kolega · příklad")).toBeHidden();
      await expect(page.getByText("Tvoje věta opravená")).toHaveCount(0);
      if (answered === 0) {
        // Opening the details stops the automatic move: this item is finished by hand.
        await page.getByRole("button", { name: "Podrobnosti" }).click();
        await expect(page.getByText("Jak by to řekl kolega · příklad")).toBeVisible();
        await page.getByLabel("Napiš tu větu").click();
        await repeatText(page);
        await expect(page.getByText("✓ Sedí.")).toBeVisible();
        await page.waitForTimeout(1500);
        expect(await itemNumber(page)).toBe(n); // stayed
        done = await next(page, n, { click: true });
      } else {
        // A matched repeat moves on by itself.
        await repeatText(page);
        done = await next(page, n);
      }
      answered++;
    }
    expect(done).toBe(true);
    await expect(page.getByText(new RegExp(`splněno ${answered} z ${answered}`, "i"))).toBeVisible();
    await expect(page.getByText("Rychlost se počítá jen u splněných odpovědí na nové věty.")).toBeVisible();
    await page.getByRole("button", { name: "Zpět na přehled" }).click();
    await expect(page.getByRole("heading", { name: "Kolik času dnes máš?" })).toBeVisible();
  });
}

test("a correct, natural answer skips the repeat and moves on by itself", async ({ page }) => {
  const items = await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  // The fake grader passes the exact reference answer with no errors.
  await answerText(page, items[0].reference_answers[0]);
  await expect(page.getByText("Splněno", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Napiš tu větu")).toHaveCount(0);
  await expect(page.getByText(/Za chvilku další věta/)).toBeVisible();
  await expect(page.getByText(/^2 ze \d+ · zbývá/)).toBeVisible({ timeout: 5_000 });
});

test("Space and Enter are the main action on the result screen", async ({ page }) => {
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await answerText(page, "no idea"); // fails: the repeat is due
  await expect(verdict(page)).toHaveText("Nesplněno");
  const field = page.getByLabel("Napiš tu větu");
  await expect(field).toBeFocused();
  await page.keyboard.type("nope");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Ještě to nesedí/)).toBeVisible();
  await field.fill("still nope");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Pořád to nesedí – můžeš pokračovat/)).toBeVisible();
  await field.blur();
  await page.keyboard.press("Space");
  await expect(page.getByText(/^2 ze \d+ · zbývá/)).toBeVisible();
});
