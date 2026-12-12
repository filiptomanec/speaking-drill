import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { answerText, chooseInput, startSession } from "./helpers";

async function noHorizontalScroll(page: import("@playwright/test").Page) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(scroll).toBeLessThanOrEqual(width);
}

test("home, stats and the drill fit the screen", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kolik času dnes máš?" })).toBeVisible();
  await noHorizontalScroll(page);
  // The side panel with this week's numbers is desktop-only.
  const aside = page.locator("aside").first();
  if (isMobile) await expect(aside).toBeHidden();
  else await expect(aside).toBeVisible();

  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "Jak se zlepšuješ" })).toBeVisible();
  await noHorizontalScroll(page);

  await page.goto("/");
  await chooseInput(page, "Text");
  await page.getByRole("button", { name: /^Začít/ }).click();
  await expect(page.getByLabel("Tvoje odpověď anglicky")).toBeVisible();
  await noHorizontalScroll(page);
  const submit = page.getByRole("button", { name: "Odeslat" });
  const box = await submit.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44); // touch target
});

test("the web app manifest and icons are valid", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const manifest = await res.json();
  expect(manifest).toMatchObject({ display: "standalone", start_url: "/" });
  expect(manifest.name).toBeTruthy();
  expect(manifest.icons.length).toBeGreaterThan(0);
  for (const icon of manifest.icons as { src: string; sizes: string }[]) {
    const r = await request.get(icon.src);
    expect(r.ok(), icon.src).toBe(true);
    expect(r.headers()["content-type"]).toMatch(/^image\//);
  }
  const apple = await request.get("/apple-icon.png");
  expect(apple.ok()).toBe(true);
});

for (const path of ["/", "/stats"]) {
  test(`no serious accessibility problems on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("no serious accessibility problems on /login", async ({ page }) => {
    await page.goto("/login");
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

/** A slow pass: the ochre "pomalu" is on screen, so axe checks its contrast. */
async function slowVerdict(page: import("@playwright/test").Page) {
  await page.route("**/api/attempts", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, passed: true, onTime: false } });
  });
}

async function seriousViolations(page: import("@playwright/test").Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} (${v.nodes.length})`);
}

test("no serious accessibility problems in the drill: prompt, result (with “pomalu”), details", async ({ page }) => {
  await slowVerdict(page);
  await startSession(page, { mode: "Bleskový překlad", input: "Text" });
  await page.waitForTimeout(1200); // entrance fades done: axe reads the final colours
  expect(await seriousViolations(page)).toEqual([]);
  await answerText(page, "We won't make it by Friday, sorry about that.");
  const slow = page.getByText("pomalu", { exact: false }).first();
  await expect(slow).toBeVisible();
  // The ochre must pass AA as normal text on white (#8a6100 ≈ 5.6 : 1).
  await page.waitForTimeout(1200); // entrance animations done: axe reads the final colours
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Podrobnosti" }).click();
  await expect(page.getByRole("dialog", { name: "Podrobnosti" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await seriousViolations(page)).toEqual([]);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("nothing is drawn or slid: marks and strikes are shown whole at once, and the flow works", async ({ page }) => {
    await page.route("**/api/attempts", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const grade = body.grade && {
        ...body.grade,
        errors: [{ span: "won't", category: "tense", severity: "noticeable", correction: "will not", explanation_cs: "x" }],
      };
      await route.fulfill({ response: res, json: { ...body, grade, passed: false, onTime: true } });
    });
    await startSession(page, { mode: "Bleskový překlad", input: "Text" });
    await answerText(page, "We won't make it by Friday.");
    const state = await page.evaluate(() => {
      const mark = document.querySelector("[data-mark] path")!;
      const strike = document.querySelector("[data-struck]")!;
      const line = document.querySelector("[data-testid=ink-line]");
      const css = (el: Element | null) => (el ? getComputedStyle(el) : null);
      return {
        markDash: css(mark)!.strokeDashoffset,
        markAnim: css(mark)!.animationName,
        strikeAnim: css(strike)!.animationName,
        strikeSize: css(strike)!.backgroundSize,
        lineAnims: line ? [...line.querySelectorAll("*")].map((e) => getComputedStyle(e).animationName).filter((n) => n !== "none" && n !== "fade") : [],
      };
    });
    expect(state.markAnim).toMatch(/^(none|fade)$/);
    expect(state.markDash).toMatch(/^0(px)?$/);
    expect(state.strikeAnim).toMatch(/^(none|fade)$/);
    expect(state.strikeSize).toBe("100% 2px");
    expect(state.lineAnims).toEqual([]);
    // The repeat and the move on still work.
    const target = await page.getByTestId("target-sentence").textContent();
    await page.getByLabel("Napiš tu větu").fill(target!.trim());
    await page.getByLabel("Napiš tu větu").press("Enter");
    await expect(page.getByText("Sedí", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Věta 2 z \d+$/ })).toBeVisible({ timeout: 5000 });
  });
});
