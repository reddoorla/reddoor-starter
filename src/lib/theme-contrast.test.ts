import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { APP_COLORS, contrast, hexOf, tailwindCss, themeColors } from "../test/theme-colors";

/**
 * The palette a site sets in `app.css` has to be legible where the TEMPLATE
 * already spends it, and nothing checked that.
 *
 * What went wrong, on roalson-interests 2026-09-17: the brand's secondary
 * colour is a light warm grey, it was assigned to `--color-secondary`, and that
 * token is a TEXT role in eight places the site never touched — the footer
 * copyright, `Field.svelte`'s description, the eyebrows on LeadText,
 * TextColumns and Testimonial, the testimonial role line, the contact intro and
 * a dev fixture. So one token assignment failed axe on every page that renders
 * a footer, at 1.97:1. It was caught by the a11y gate, which is late: the gate
 * needs a built site and a browser, it names one node rather than the class,
 * and on a fresh clone it is pointed at fixtures and would not have run on a
 * real page at all.
 *
 * The naming is what makes this a trap. `--color-secondary` asserts that the
 * token is text-capable, and a brand's "secondary colour" very often is not.
 *
 * So this is a unit test, and it fails in milliseconds with no browser. It
 * encodes the pairs the template's own markup composes; a site that changes the
 * palette runs it unchanged and learns immediately.
 */

const AA_NORMAL_TEXT = 4.5;

/** Tokens the template renders as text on a LIGHT ground. */
const LIGHT_GROUND_TEXT = ["secondary", "primary", "dark", "black", "error"] as const;
/** The light grounds those land on. */
const LIGHT_GROUNDS = ["background", "white"] as const;

/** Tokens the template renders as text on a DARK ground. */
const DARK_GROUND_TEXT = ["white"] as const;
/** The dark grounds those land on. */
const DARK_GROUNDS = ["primary", "dark", "black"] as const;

/**
 * `bg-light` is deliberately NOT in LIGHT_GROUNDS. It is a ground the template
 * uses (17 occurrences), but no component currently puts a `text-*` token
 * inside one — in the only file where both appear, `/dev/animate-in`, they are
 * siblings. Asserting the pair today would fail the template's own placeholder
 * palette, where `secondary` #6b7280 on `light` #e5e7eb measures 3.90:1.
 *
 * That measurement is the point of this comment rather than a reason to ignore
 * it: the pair is one nesting away from being real, and it is already below AA
 * in the shipped defaults. If you put secondary text on `bg-light`, add "light"
 * to LIGHT_GROUNDS and fix whichever value then fails.
 */
const KNOWN_UNCOMPOSED_GROUND = "light";

const REPO_ROOT = process.cwd();

/** Every .svelte file under src/. A plain walk rather than fs.globSync, which
 *  needs Node 22 while package.json#engines allows 20. */
function svelteFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) svelteFiles(full, acc);
    else if (entry.name.endsWith(".svelte")) acc.push(full);
  }
  return acc;
}

describe("theme contrast", () => {
  it.each(LIGHT_GROUND_TEXT.flatMap((text) => LIGHT_GROUNDS.map((ground) => ({ text, ground }))))(
    "text-$text on bg-$ground meets AA",
    ({ text, ground }) => {
      const ratio = contrast(hexOf(text), hexOf(ground));
      expect(
        ratio,
        `--color-${text} on --color-${ground} is ${ratio.toFixed(2)}:1, below AA ` +
          `(${AA_NORMAL_TEXT}:1). The template renders text-${text} on this ground, so ` +
          `this fails on every page that does. Either darken --color-${text}, or — if the ` +
          `brand colour must stay as it is — give it a fill-only token of its own and set ` +
          `--color-${text} to an AA-safe value. Do not silence this by changing the pair.`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    },
  );

  it.each(DARK_GROUND_TEXT.flatMap((text) => DARK_GROUNDS.map((ground) => ({ text, ground }))))(
    "text-$text on bg-$ground meets AA",
    ({ text, ground }) => {
      const ratio = contrast(hexOf(text), hexOf(ground));
      expect(
        ratio,
        `--color-${text} on --color-${ground} is ${ratio.toFixed(2)}:1, below AA.`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    },
  );

  // Field can sit on any light ground, and its error text went unmeasured until
  // a site's off-white took it below AA (#152).
  it("text-error meets AA on bg-light too", () => {
    expect(contrast(hexOf("error"), hexOf("light"))).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });

  /**
   * axe cannot parse a `none` component, so every colour Tailwind writes with
   * one must be overridden in app.css (#152). Checked against Tailwind's own
   * sheet, so a dropped or reverted override fails.
   */
  it("measures every colour app.css declares, and every none-hued one Tailwind ships", () => {
    const own = Object.keys(APP_COLORS).filter((t) => !["transparent", "current"].includes(t));
    const noneHued = Object.entries(themeColors(tailwindCss))
      .filter(([, value]) => /\bnone\b/.test(value))
      .map(([token]) => token);
    expect(noneHued.length, "read no none-hued colour from Tailwind's theme.css").toBeGreaterThan(
      0,
    );
    for (const token of [...own, ...noneHued]) expect(() => hexOf(token), token).not.toThrow();
  });

  /**
   * Completeness, so the lists above cannot quietly fall behind the markup.
   * A new `text-<token>` class is a new claim that the token is legible
   * somewhere; this fails until someone says which ground it lands on.
   */
  it("every text-<theme token> in src is classified by ground", () => {
    const files = svelteFiles(resolve(REPO_ROOT, "src"));
    const known = new Set<string>([...LIGHT_GROUND_TEXT, ...DARK_GROUND_TEXT]);
    const themeTokens = Object.keys(APP_COLORS).filter(
      (t) => !["transparent", "current"].includes(t),
    );
    const found = new Set<string>();
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\btext-([a-z0-9-]+)\b/g)) {
        if (themeTokens.includes(m[1])) found.add(m[1]);
      }
    }
    const unclassified = [...found].filter((t) => !known.has(t));
    expect(
      unclassified,
      `These tokens are used as text but are not in LIGHT_GROUND_TEXT or ` +
        `DARK_GROUND_TEXT, so their contrast is unmeasured: ${unclassified.join(", ")}. ` +
        `Add each to the list matching the ground it renders on.`,
    ).toEqual([]);
    // Guard the guard: if this found nothing at all, the scan is broken.
    expect(found.size).toBeGreaterThan(0);
    expect(KNOWN_UNCOMPOSED_GROUND).toBe("light");
  });
});
