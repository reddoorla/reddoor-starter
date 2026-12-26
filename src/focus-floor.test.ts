import { describe, it, expect } from "vitest";
import { render } from "@testing-library/svelte";
import Fixtures from "./routes/dev/a11y-fixtures/+page.svelte";
import {
  appCss,
  contrast,
  focusRingOf,
  FOCUS_RINGS,
  groundsOf,
  hexOf,
  worstOn,
} from "./test/theme-colors";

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

/** A link inside nested grounds, outermost first. */
const linkOn = (...grounds: string[]) => {
  const host = document.createElement("div");
  host.innerHTML = grounds.reduceRight(
    (html, cls) => `<div class="${cls}">${html}</div>`,
    "<a href='/'>x</a>",
  );
  return host.querySelector("a")!;
};

const FLOOR_REACHES = 'a, button, summary, [tabindex]:not([tabindex="-1"])';
/** A ring the element draws for itself wins over the floor. */
const OWN_RING = /(?:^|\s)focus(?:-visible)?:(?:ring|outline)-(?!none|hidden)/;
const NO_OUTLINE = /(?:^|\s)focus(?:-visible)?:outline-(?:none|hidden)/;

describe("the focus ring on each ground", () => {
  it("is what the floor draws", () => {
    // Without this, a floor put back to one colour would leave every case
    // below measuring rules that nothing reads.
    const floor = [...css.matchAll(/:focus-visible\s*\{([^}]*)\}/g)].map(([, body]) => body);
    expect(floor.some((body) => /outline(-color)?:[^;]*var\(--focus-ring\b/.test(body))).toBe(true);
  });

  // WCAG 1.4.11, on what the axe gate loads. Rendered, not scanned: a button's
  // own fill and a decorative mark are not grounds, and recolouring one is a
  // design edit with nothing wrong in it. If a component added to that page
  // needs a browser or an env module to mount, mock it here.
  it("shows at 3:1 or better around everything focusable on the fixtures page", () => {
    const { container } = render(Fixtures);
    const measured = [...container.querySelectorAll(FLOOR_REACHES)].filter(
      (el) => !OWN_RING.test(el.getAttribute("class") ?? ""),
    );
    expect(measured.length, "nothing on the page takes the floor's ring").toBeGreaterThan(0);
    for (const el of measured) {
      const name = `"${el.textContent?.trim()}"`;
      expect(el.getAttribute("class") ?? "", `${name} turns its ring off`).not.toMatch(NO_OUTLINE);
      const { pair, ratio } = worstOn(focusRingOf(el), groundsOf(el.parentElement));
      expect(
        ratio,
        `the ring around ${name}, ${pair}: add that ground's class to a --focus-ring rule in app.css`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it("shows at 3:1 or better on every ground a --focus-ring rule names", () => {
    const named = FOCUS_RINGS.flatMap(({ selector }) =>
      [...selector.matchAll(/\.([\w-]+)/g)].map(([, cls]) => cls),
    );
    expect(named.length, "no --focus-ring rule names a ground").toBeGreaterThan(0);
    for (const cls of named) {
      // `.from-dark` names a gradient by one stop. The band's other stops are its
      // own, and are measured where it is rendered.
      const stop = /^(?:from|via|to)-(.+)/.exec(cls)?.[1];
      const link = linkOn(stop ? `bg-linear-to-b ${cls} from-${stop} to-${stop}` : cls);
      const { pair, ratio } = worstOn(focusRingOf(link), groundsOf(link.parentElement));
      expect(ratio, pair).toBeGreaterThanOrEqual(3);
    }
  });

  it("comes back on a light ground nested in a dark one", () => {
    for (const cls of ["bg-background", "bg-white", "bg-light"]) {
      const link = linkOn("bg-dark", cls);
      expect(
        worstOn(focusRingOf(link), groundsOf(link.parentElement)).ratio,
        `${cls} must set its own ring, or it inherits a dark band's`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});
