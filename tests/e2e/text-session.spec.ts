import { expect, test } from "./fixtures";
import { answerText, next, startSession } from "./helpers";

for (const mode of ["Bleskový překlad", "Rychlá odpověď"] as const) {
  test(`a full written session: ${mode}`, async ({ page }) => {
    await startSession(page, { mode, input: "Text" });
    let answered = 0;
    let done = false;
    while (!done && answered < 15) {
      await answerText(page, "We should move the data fetching into a custom hook before the release");
      answered++;
      // The reference answer and the alternatives are on the feedback screen.
      await expect(page.getByText("Jak by to řekl kolega · příklad")).toBeVisible();
      done = await next(page);
    }
    expect(done).toBe(true);
    await expect(page.getByText(new RegExp(`splněno ${answered} z ${answered}`, "i"))).toBeVisible();
    await expect(page.getByText("Rychlost se počítá jen u splněných odpovědí na nové věty.")).toBeVisible();
    await page.getByRole("button", { name: "Zpět na přehled" }).click();
    await expect(page.getByRole("heading", { name: "Kolik času dnes máš?" })).toBeVisible();
  });
}
