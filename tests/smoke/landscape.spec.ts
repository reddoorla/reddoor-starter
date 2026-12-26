import { test, expect, devices, type Browser, type Page } from "@playwright/test";
import { HYDRATED, HYDRATION_TIMEOUT } from "./routes";

// A phone held sideways must not be locked out of the site (WCAG 2.1 SC 1.3.4,
// Orientation). The template used to mount `LandscapeModal` from the root
// layout, which paints an opaque black `aria-modal="true"` overlay — no close
// button, no Escape, nothing reachable behind it — on ANY coarse-pointer device
// in landscape under 1024px. No gate viewport was landscape-shaped, so nothing
// ever exercised it (reddoor-starter#121, beachfront-dentistry e8b5fe6).
//
// Two earlier cuts of this spec are why it measures so much. The first counted
// the overlay immediately after `goto` and passed green with the lockout still
// mounted — the count was taken before hydration, so it could never fail. The
// second clicked a control to prove hydration, and failed in BOTH orientations,
// including the portrait control where no overlay exists: a single click issued
// against not-yet-hydrated markup does nothing and is never retried. So:
//
//   - the two media queries LandscapeModal reads are read back from the page,
//     so "no overlay" can never mean "the device was never emulated";
//   - the verdict waits for hydration (the marker the root layout writes), not
//     for a fixed window, so it cannot be taken before hydration has had its say;
//   - operability is probed with a retrying click, which is the positive half —
//     a landscape phone can actually work the page, not merely lack an overlay.
//     A click that an overlay covers is read as the overlay appearing, not as a
//     timeout.
const FIXTURES = "/dev/a11y-fixtures";
const MODAL = '[role="dialog"][aria-modal="true"]';

/** Retrying click: a single click can land on markup that has not hydrated yet,
 *  where it does nothing at all. Re-issued until the Svelte-state accordion
 *  actually opens, which only happens once the client bundle is live. Returns
 *  false as soon as an overlay is up over the trigger: the click could never
 *  land, so that is the verdict, not a 20 s timeout. */
async function isOperable(page: Page) {
  const trigger = page.getByRole("button", { name: "What is this page?" });
  let covered = false;
  await expect(async () => {
    if ((await page.locator(MODAL).count()) > 0) {
      covered = true;
      return;
    }
    await trigger.click({ timeout: 1000 });
    await expect(trigger).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass({ timeout: 20000 });
  return !covered;
}

async function measure(browser: Browser, device: (typeof devices)[string]) {
  const context = await browser.newContext({ ...device });
  try {
    const page = await context.newPage();
    await page.goto(FIXTURES, { waitUntil: "domcontentloaded" });

    const media = await page.evaluate(() => ({
      coarse: window.matchMedia("(pointer: coarse)").matches,
      narrowLandscape: window.matchMedia("(orientation: landscape) and (max-width: 1023px)")
        .matches,
    }));

    // The root layout writes HYDRATED in its onMount. LandscapeModal, when it is
    // mounted there, sets its overlay state in its own onMount, which runs
    // first; Svelte applies that state in the same flush, before anything
    // outside the page can read the marker. So the marker is the point at
    // which the overlay, if any, is in the DOM. Waiting for it takes no window.
    await expect(page.locator(HYDRATED)).toBeAttached({ timeout: HYDRATION_TIMEOUT });
    const overlayBefore = await page.locator(MODAL).count();

    // Not probed when an overlay is up: it covers the viewport, so the click
    // would be measuring the overlay, and the overlay IS the failure.
    const operable = overlayBefore > 0 ? false : await isOperable(page);

    // Counted again after the probe, so a flush that lands just after the marker
    // is still seen.
    const overlayAfter = await page.locator(MODAL).count();
    const overlayAppeared = overlayBefore > 0 || overlayAfter > 0;

    return { ...media, overlayAppeared, operable };
  } finally {
    await context.close();
  }
}

test(
  "a phone in landscape is not locked out by a modal overlay",
  { tag: "@smoke" },
  async ({ browser }) => {
    const m = await measure(browser, devices["iPhone 13 landscape"]);
    // Preconditions: the device really is the one the lockout targeted.
    expect({ coarse: m.coarse, narrowLandscape: m.narrowLandscape }).toEqual({
      coarse: true,
      narrowLandscape: true,
    });
    expect(m.overlayAppeared, "a modal overlay appeared on a phone in landscape").toBe(false);
    expect(m.operable, "the page could not be operated on a phone in landscape").toBe(true);
  },
);

// Control: the same page and the same assertions on a device the lockout never
// targeted. It passes with the lockout still mounted, which is what makes the
// landscape result above evidence rather than an untested assertion.
test(
  "a phone in portrait shows no modal overlay either (control)",
  { tag: "@smoke" },
  async ({ browser }) => {
    const m = await measure(browser, devices["iPhone 13"]);
    expect({ coarse: m.coarse, narrowLandscape: m.narrowLandscape }).toEqual({
      coarse: true,
      narrowLandscape: false,
    });
    expect(m.overlayAppeared).toBe(false);
    expect(m.operable).toBe(true);
  },
);
