// Tests E4 and E8: the menu's four links in order, the logo's links, and a missing page.
import { expect, test } from "@playwright/test";
import { PUBLIC } from "./helpers.ts";

const menu = [
  { label: "AED Programs", href: "/aed-programs" },
  { label: "Our Story", href: "/our-story" },
  { label: "Grants & Community", href: "/community" },
  { label: "Contact Us", href: "/contact" },
];

test("E4 the menu holds the four links, in order; each closes it and leads to its page", async ({
  page,
}) => {
  await page.goto("/");
  // The menu's links are the links that hold a level-1 heading; the page has none until it opens.
  const links = page.getByRole("link").filter({ has: page.getByRole("heading", { level: 1 }) });

  for (const [index, item] of menu.entries()) {
    await page.goto("/");
    await page.getByRole("button", { name: "toggle nav" }).click();
    await expect(links).toHaveCount(menu.length);
    const link = links.nth(index);
    await expect(link).toBeVisible();
    await expect(link).toHaveText(item.label);
    await expect(link).toHaveAttribute("href", item.href);

    await link.click();
    await expect(page).toHaveURL(`${PUBLIC}${item.href}`);
    // The menu fades out before the page's own heading is the only one.
    await expect(links).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: item.label })).toBeVisible();
  }
});

test("E4 the menu's four links are all visible when it is open", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "toggle nav" }).click();
  const links = page.getByRole("link").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(links).toHaveText(menu.map((item) => item.label));
  for (const item of menu) {
    await expect(links.filter({ hasText: item.label })).toBeVisible();
  }
});

test("E4 both links named Caltex Medical, in the header and in the footer, lead to /", async ({
  page,
}) => {
  await page.goto("/aed-programs");
  const logos = page.getByRole("link", { name: "Caltex Medical", exact: true });
  await expect(logos).toHaveCount(2);
  for (const logo of await logos.all()) {
    await expect(logo).toHaveAttribute("href", "/");
  }
  await logos.first().click();
  await expect(page).toHaveURL(`${PUBLIC}/`);
});

test("E8 a missing page is a 404 that says so, with a link to /", async ({ page }) => {
  for (const path of ["/nope", "/foo%5C"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByText("Page not found").first()).toBeVisible();
    await expect(page.locator('a[href="/"]').first()).toBeVisible();
  }
});
