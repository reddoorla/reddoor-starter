import { test, expect } from "@playwright/test";

import { axe } from "../interaction/axe";

const pages = [
  { path: "/dev/a11y-fixtures", name: "a11y fixtures" },
  { path: "/dev/animate-in", name: "animate-in demo" },
];

for (const { path, name } of pages) {
  test(`${name} has no axe violations`, { tag: "@smoke" }, async ({ page }) => {
    // Audit under reduced-motion: the animate-in effects no-op (elements render
    // at full opacity immediately), so axe never samples a mid-fade element —
    // whose blended color would trip a spurious color-contrast violation. This
    // is also the correct a11y baseline (motion-averse users see this state).
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    // The layout's skip link + main landmark render on every page (WCAG 2.4.1).
    await expect(page.locator('a[href="#main-content"]')).toHaveCount(1);
    await expect(page.locator("main#main-content")).toHaveCount(1);
    // A second <main> nested in the layout's is a landmark defect the axe tags
    // below do not run, so count every <main> here.
    await expect(page.locator("main")).toHaveCount(1);
    const results = await axe(page)
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    // A rule that throws is filed under `incomplete` and skipped for the whole
    // page, so an empty `violations` proves nothing by itself (#152).
    const crashed = results.incomplete.filter(({ nodes }) =>
      nodes.some((n) => [...n.any, ...n.all, ...n.none].some((c) => c.id === "error-occurred")),
    );
    expect(crashed, "axe rules that crashed").toEqual([]);
    const contrast = results.passes.find(({ id }) => id === "color-contrast");
    expect(contrast?.nodes.length ?? 0, "text nodes measured for contrast").toBeGreaterThan(0);
  });
}
