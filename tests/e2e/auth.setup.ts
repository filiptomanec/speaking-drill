import { expect, test as setup } from "@playwright/test";
import { PASSWORD } from "./helpers";

setup("sign in once and keep the cookie", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Heslo").fill(PASSWORD);
  await page.getByRole("button", { name: "Přihlásit" }).click();
  await expect(page.getByRole("heading", { name: "Kolik času dnes máš?" })).toBeVisible();
  await page.context().storageState({ path: "tests/e2e/.auth/owner.json" });
});
