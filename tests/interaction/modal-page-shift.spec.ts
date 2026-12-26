import { expect, test } from "@playwright/test";
import { openModal } from "./open-modal";

// Playwright hides scrollbars by default, and overlay ones take no layout
// space, so with either this measurement passes whatever the modal does (#160).
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

for (const gutter of ["stable", "auto"]) {
  test(`opening the modal does not resize the page behind it (scrollbar-gutter: ${gutter})`, async ({
    page,
  }) => {
    await page.goto("/dev/a11y-fixtures", { waitUntil: "domcontentloaded" });
    await page.addStyleTag({ content: `html { scrollbar-gutter: ${gutter} !important; }` });
    const measure = () =>
      page.evaluate(() => ({
        main: document.querySelector("main")!.getBoundingClientRect().width,
        scrollbar: window.innerWidth - document.documentElement.clientWidth,
      }));

    const before = await measure();
    expect(before.scrollbar, "control: this browser has a classic scrollbar").toBeGreaterThan(0);
    await openModal(page);
    expect((await measure()).main).toBe(before.main);
  });
}
