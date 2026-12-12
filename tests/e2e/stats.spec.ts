import { expect, test } from "./fixtures";
import { dayLabel, weekStart } from "../../src/lib/stats";
import { EXPECTED, wednesdayOf } from "./fixture-data";

const rowFor = (page: import("@playwright/test").Page, weeksAgo: number) =>
  page.getByRole("row").filter({ has: page.getByRole("cell", { name: dayLabel(weekStart(wednesdayOf(weeksAgo))), exact: true }) });

/** The weekly table is kept under "Po týdnech". */
async function openWeeks(page: import("@playwright/test").Page) {
  await page.getByText("Po týdnech").click();
}

test("speaking stats show the seeded history", async ({ page }) => {
  await page.goto("/stats");
  await openWeeks(page);
  const row = rowFor(page, EXPECTED.voiceWeek.weeksAgo);
  await expect(row).toContainText(`${EXPECTED.voiceWeek.rate} ${EXPECTED.voiceWeek.n}`);
  await expect(row).toContainText(`${EXPECTED.voiceWeek.msPerWord} ${EXPECTED.voiceWeek.msPerWordN}`);
  await expect(row).toContainText(`${EXPECTED.voiceWeek.tempo} ${EXPECTED.voiceWeek.tempoN}`);
  await expect(page.getByText(EXPECTED.voiceError, { exact: true })).toBeVisible();
});

test("writing stats are separate", async ({ page }) => {
  await page.goto("/stats?input=text");
  await openWeeks(page);
  const row = rowFor(page, EXPECTED.textWeek.weeksAgo);
  await expect(row).toContainText(`${EXPECTED.textWeek.rate} ${EXPECTED.textWeek.n}`);
  await expect(row).toContainText(`${EXPECTED.textWeek.latency} ${EXPECTED.textWeek.latencyN}`);
  // The speaking week is empty here.
  await expect(rowFor(page, EXPECTED.voiceWeek.weeksAgo)).toContainText("– (n = 0)");
});
