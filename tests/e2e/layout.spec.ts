import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { chooseInput } from "./helpers";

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
