import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { appCss, contrast, groundOf, hexOf, THEME } from "./test/theme-colors";

// Focus styling in this template is opt-in per component: the buttons on the
// fixtures page carry their own rings and everything else falls back to the
// UA's 1px hairline, which is invisible on a dark nav or over a photo hero
// (WCAG 2.4.7). There was no floor at all — `grep -a "focus-visible" src/app.css`
// returned nothing. This asserts the floor exists and is legible, since a CSS
// cascade rule is not reachable from jsdom, which resolves no stylesheets.
const css = appCss;

// What docs/accessibility.md promises the floor reaches.
const REACHED = [
  '<a href="/">x</a>',
  "<button>x</button>",
  "<summary>x</summary>",
  '<div tabindex="0">x</div>',
];
const reaches = (selector: string, html: string) => {
  const host = document.createElement("div");
  host.innerHTML = html;
  try {
    return host.firstElementChild!.matches(selector || "*");
  } catch {
    return false;
  }
};

describe("the keyboard-focus floor", () => {
  it("gives every link, button, summary and tabbable element a visible outline at 3:1 or better on the page ground", () => {
    // Chosen by what each rule reaches, not by its place in the file, and
    // read in source order so a later rule's outline wins as it does in the
    // cascade.
    const floor = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, prelude]) => prelude.includes(":focus-visible"))
      .filter(([, prelude]) =>
        REACHED.every((html) => reaches(prelude.replace(/:focus-visible/g, "").trim(), html)),
      )
      .map(([, , body]) => body)
      .join(";");
    expect(
      floor,
      "no :focus-visible rule reaches a link, a button, a summary and a tabbable element",
    ).not.toBe("");
    const style = [
      ...floor.matchAll(
        /(?<![\w-])outline(?:-style)?:[^;]*?\b(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|auto)\b/g,
      ),
    ].pop()?.[1];
    expect(style, "the floor's outline has no style, so it draws nothing").toBeDefined();
    expect(["none", "hidden"]).not.toContain(style);
    const ring = [
      ...floor.matchAll(/(?<![\w-])outline(?:-color)?:[^;]*var\(--color-([a-z0-9-]+)\)/g),
    ].pop()?.[1];
    expect(ring, "the floor's outline colour is not a var(--color-*) theme token").toBeDefined();
    for (const ground of ["background", "white"]) {
      expect(
        contrast(hexOf(ring!), hexOf(ground)),
        `${ring} ring on ${ground}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

/** The `--focus-ring` token a ground hands its children, or undefined. A later
 *  rule wins, as it does in the cascade: every one is `:where()`. */
const ringOn = (groundClass: string) => {
  const host = document.createElement("div");
  host.innerHTML = `<div class="${groundClass}"><a href="/">x</a></div>`;
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, prelude, body]) => ({
      selector: prelude.trim(),
      ring: /--focus-ring:\s*var\(--color-([a-z0-9-]+)\)/.exec(body)?.[1],
    }))
    .filter(({ selector, ring }) => ring && host.querySelector("a")!.matches(selector))
    .pop()?.ring;
};

/** Painted marks with nothing focusable inside: Slider's dots. */
const NOT_GROUNDS = ["bg-gray-500", "bg-gray-800"];

/** Every resting theme-coloured `bg-*` class in the markup under src/. */
const groundsInMarkup = (() => {
  const found = new Set<string>();
  for (const file of readdirSync(resolve(process.cwd(), "src"), { recursive: true })) {
    if (!String(file).endsWith(".svelte")) continue;
    const source = readFileSync(join(process.cwd(), "src", String(file)), "utf8");
    for (const [cls, token] of source.matchAll(
      /(?<![\w:/.-])bg-([a-z0-9-]+)(?:\/\d+)?(?![\w-])/g,
    )) {
      if (token in THEME && token !== "transparent" && !NOT_GROUNDS.includes(cls)) found.add(cls);
    }
  }
  return [...found].sort();
})();

describe("the focus ring on each ground", () => {
  it("is what the floor draws", () => {
    // Without this, a floor put back to one colour would leave every case
    // below measuring rules that nothing reads.
    const floor = [...css.matchAll(/:focus-visible\s*\{([^}]*)\}/g)].map(([, body]) => body);
    expect(floor.some((body) => /outline(-color)?:[^;]*var\(--focus-ring\b/.test(body))).toBe(true);
  });

  it("finds the template's grounds", () => {
    expect(groundsInMarkup).toEqual(expect.arrayContaining(["bg-white"]));
  });

  // WCAG 1.4.11. A ground with no rule gets the floor's own colour.
  it.each(groundsInMarkup)("shows at 3:1 or better on %s", (cls) => {
    const el = document.createElement("div");
    el.className = cls;
    const ground = groundOf(el);
    expect(ground.hex, `${cls} is unmeasured`).toBeTruthy();
    const ring = ringOn(cls) ?? "primary";
    expect(
      contrast(hexOf(ring), ground.hex!),
      `the ${ring} focus ring on ${cls}: add the class to a --focus-ring rule in app.css`,
    ).toBeGreaterThanOrEqual(3);
  });

  it("comes back on a light ground nested in a dark one", () => {
    for (const cls of ["bg-background", "bg-white", "bg-light"]) {
      expect(
        ringOn(cls),
        `${cls} must set its own ring, or it inherits a dark band's`,
      ).toBeDefined();
    }
  });
});
