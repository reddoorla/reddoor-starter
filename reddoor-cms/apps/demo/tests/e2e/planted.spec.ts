// Planted red, to see what CI keeps of it. Taken out before this lands.
import { expect, test } from "@playwright/test";

test("planted: red on purpose", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1").first()).toHaveText("not this", { timeout: 500 });
});
