// Test E12: "Request Info" opens a panel with the two contact links and no form, and sends nothing
// but the font, which the repository does not hold.
import { expect, test } from "@playwright/test";
import { CONTACT } from "../../src/lib/constants/contact.ts";

const FONT = "/fonts/PPMori-SemiBold.otf";

for (const { path, buttonCount } of [
  { path: "/", buttonCount: 1 },
  { path: "/our-story", buttonCount: 2 },
]) {
  test(`E12 ${path}: each "Request Info" opens the panel, which submits nothing`, async ({
    page,
  }) => {
    await page.goto(path);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));

    const buttons = page.getByRole("button", { name: "Request Info", exact: true });
    await expect(buttons).toHaveCount(buttonCount);
    for (let index = 0; index < buttonCount; index++) {
      await buttons.nth(index).click();
      const panel = page.getByRole("heading", { level: 3, name: /^Contact / });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("link", { name: CONTACT.email })).toHaveAttribute(
        "href",
        `mailto:${CONTACT.email}`,
      );
      await expect(panel.getByRole("link", { name: CONTACT.phoneDisplay })).toHaveAttribute(
        "href",
        `tel:${CONTACT.phoneTel}`,
      );
      expect(await page.locator("form, input, textarea").count()).toBe(0);
      await page.getByRole("button", { name: "close" }).last().click();
      await expect(panel).toBeHidden();
    }
    expect(requests.filter((path) => path !== FONT)).toEqual([]);
  });
}
