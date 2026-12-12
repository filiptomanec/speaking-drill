import { expect, test } from "./fixtures";
import { PASSWORD } from "./helpers";

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("pages and API answers carry the security headers (regression: none were set)", async ({ request }) => {
    const responses = [
      await request.get("/login"),
      await request.get("/", { maxRedirects: 0 }),
      await request.post("/api/sessions", { data: {} }),
    ];
    for (const res of responses) {
      const h = res.headers();
      expect(h["x-frame-options"], res.url()).toBe("DENY");
      expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(h["permissions-policy"]).toContain("microphone=(self)");
    }
  });

  test("pages redirect to the login, the API answers 401", async ({ page, request }) => {
    for (const path of ["/", "/stats"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    }
    const res = await request.post("/api/sessions", { data: { mode: "translation", inputMode: "text", minutes: 5 } });
    expect(res.status()).toBe(401);
  });

  test("a wrong password is refused, the right one signs in", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Heslo").fill("definitely-wrong");
    await page.getByRole("button", { name: "Přihlásit" }).click();
    await expect(page.getByText("Špatné heslo.")).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel("Heslo").fill(PASSWORD);
    await page.getByRole("button", { name: "Přihlásit" }).click();
    await expect(page.getByRole("heading", { name: "Kolik času dnes máš?" })).toBeVisible();
    const cookie = (await page.context().cookies()).find((c) => c.name === "sd_session");
    expect(cookie?.httpOnly).toBe(true);
  });
});

test("logging out ends the session", async ({ browser }) => {
  // Its own sign-in, so logging out doesn't touch the shared cookie of the other tests.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Heslo").fill(PASSWORD);
  await page.getByRole("button", { name: "Přihlásit" }).click();
  await page.getByRole("link", { name: "Statistiky" }).first().click();
  await page.getByRole("button", { name: "Odhlásit se" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/stats");
  await expect(page).toHaveURL(/\/login$/);
  await context.close();
});
